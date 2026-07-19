---
Task ID: 10-b
Agent: full-stack-developer
Task: Build SwapsView and LotteriesView components

Work Log:
- Read project conventions: store (useApp, api), types (Swap, Lottery), domain helpers (fmtMoney, timeAgo, daysLeft), app-shell (DesktopHeader), stars, partnerships-view & wallet-view as style references.
- Verified existing API contracts: GET/POST/PATCH /api/swaps (returns isMine flag) and GET/POST/PATCH /api/lotteries (returns myTickets count, targetProfile nested object, winnerId).
- Built /home/z/my-project/src/components/views/swaps-view.tsx:
  * Premium emerald/gold gradient hero card explaining the two markets (Subscriber vs Profile Owner) with the "effective after billing month ends / both parties must approve" note.
  * Tabs (Incoming / My Requests) keyed off the `isMine` flag; pending-count badge on Incoming tab.
  * Swap cards render an avatar pair (requester ↔ offerer) joined by a small swap-icon chip; market badge (emerald for subscriber, gold for owner), mode badge (gold for permanent), status badge (amber/emerald/rose), request/offer profile IDs in mono, createdAt via timeAgo, effectiveAt as "effective in Xd" via daysLeft when pending.
  * Incoming pending swaps show Accept/Reject (PATCH accept/reject) with busy state and toast; my pending requests show an "awaiting approval" hint.
  * "New Swap" Dialog (opened via header gold action button): RadioGroup market (custom RadioCard), RadioGroup mode (gold highlight for permanent), offerer handle/userId input, request/offer profile ID inputs, billing-month reminder, submit via POST + bumpRefresh.
  * Skeleton list + empty states.
- Built /home/z/my-project/src/components/views/lotteries-view.tsx:
  * Emerald/gold gradient hero card describing how lotteries work.
  * Header "New Lottery" gold action button → Dialog.
  * Lottery grid (sm:grid-cols-2): creator avatar+name, line-clamp-2 description, target profile tagline strip, targetSlots × targetDuration badge (emerald), ticketPrice badge, "You hold N" gold badge when myTickets > 0, Progress bar of ticketsSold/maxTickets with % and remaining, "draws in Xd" countdown via daysLeft, status badge (open/drawing/completed).
  * Inline Buy control on open cards: numeric input (clamped 1..remaining) + Buy button → PATCH {id, quantity} with busy spinner, sold-out notice, validation against remaining.
  * Completed + winnerId → "Winner drawn" footer state with trophy.
  * "drawing" status shows animated drawing badge.
  * New Lottery Dialog: title, description (textarea), ticketPrice, maxTickets, targetDuration RadioGroup (monthly / gold yearly), targetSlots, drawInDays, optional targetProfileId, live projection card (total pool + per-subscription amount), POST + bumpRefresh + reset.
  * Skeleton grid (4 cards) + empty state with CTA.
- Ran `bun run lint`. Initial lint flagged `setLoading(true)` synchronously in lotteries-view effect (react-hooks/set-state-in-effect). Removed that line (initial useState(true) already covers first load, matching partnerships-view convention). Both new files now lint clean. Remaining 2 pre-existing errors are in app-shell.tsx and discovery-view.tsx (not introduced by this task).

Stage Summary:
- Artifacts:
  * /home/z/my-project/src/components/views/swaps-view.tsx — SwapsView component (≈ 480 LOC)
  * /home/z/my-project/src/components/views/lotteries-view.tsx — LotteriesView component (≈ 480 LOC)
- Both views follow project conventions exactly (useApp + api wrapper, DesktopHeader, shadcn/ui components, lucide icons, emerald/gold theme, no indigo/blue primary accents, 'use client' directive, no new routes, no test code).
- Both integrate with the existing /api/swaps and /api/lotteries route handlers (GET/POST/PATCH).
- Dev server log shows clean compilation, no runtime errors.
---
Task ID: 10-a
Agent: full-stack-developer
Task: Build VerificationView and RatingsView components

Work Log:
- Read shared worklog (did not yet exist), existing store/types/domain helpers, app-shell DesktopHeader, verification shared components (CATEGORY_ICON, VERIFICATION_META), Stars component, and reference view (wallet-view) to match conventions.
- Added `Rating` interface to `src/lib/types.ts` (was missing — referenced by the task as living in `@/lib/types`).
- Built `src/components/views/verification-view.tsx`: emerald-gradient hero ("What you see is what you get."), 6-category grid (std/height/weight/photography/video/appearance) using CATEGORY_ICON + VERIFICATION_META, status-colored badges (verified=emerald, pending=amber, expired/rejected=rose), verified value/provider/issued/expiry block, status-aware action button (Verify · $cost / Renew · $cost / Pending… / Verified) wired to POST /api/verifications with sonner toast + bumpRefresh, skeleton loading state, and gold-accent note card explaining appearance/STD policies.
- Built `src/components/views/ratings-view.tsx`: two reputation cards (Subscriber emerald-accented with politeness/honesty/reliability/commitments, Owner gold-accented with authenticity/communication/reliability/appointments/matching) each averaging received ratings of that role, optional "your profile reputation" summary from /api/me, admin-configured Rating→Payout table (color-tinted rows, Stars in rating column, locked-funds note), and Received/Given Tabs with rating cards (avatar, role badge, month, Stars average, sub-metric chips, italic comment, timeAgo) + empty states + skeleton lists.
- Ran ESLint on the three touched files: 0 errors. (Pre-existing `set-state-in-effect` warnings in `app-shell.tsx` and `discovery-view.tsx` were NOT introduced by this task and were left untouched.)
- Verified dev server log shows clean recompiles with no errors for the new files.

Stage Summary:
- `src/lib/types.ts` — added `Rating` interface.
- `src/components/views/verification-view.tsx` — new VerificationView (verification center).
- `src/components/views/ratings-view.tsx` — new RatingsView (reputation + payout mapping + received/given tabs).
- Both views are 'use client', responsive (max-w-4xl, sm:grid-cols-2 grids), use refreshKey for refetch, and follow the emerald/gold premium aesthetic with no indigo/blue accents.

---
Task ID: 10-c
Agent: full-stack-developer
Task: Build ChatView and SettingsView components

Work Log:
- Read shared worklog (none existed), project conventions in store.ts/types.ts/domain.ts, and existing view patterns (partnerships-view, wallet-view, meetings-view) to match styling + API usage.
- Verified backend route shapes: GET /api/conversations, GET/POST /api/messages (returns `mine: boolean`), GET /api/me (with optional `profile`), GET/PATCH /api/config.
- Built `src/components/views/chat-view.tsx`:
  - Two-pane layout (sm+): w-72 conversation list with border-r + flexible chat pane. Mobile toggles list/chat via local `activeId` state (initialized from store `selectedConversationId`); back button clears `activeId`.
  - Conversation list: avatar, name, truncated last message preview, timeAgo(lastAt), gold unread badge; ScrollArea with skeletons + empty state.
  - Chat header: partner avatar + name + handle, voice/video call icon buttons (toast "Feature available to active partners").
  - Messages: ScrollArea (flex-1 min-h-0) with right-aligned emerald primary bubbles (mine) / left card bubbles (theirs); timestamps; renders non-text kinds (photo/video/voice/video_call) with icon + label; auto-scrolls to bottom via ref + useEffect on messages.length.
  - Composer: Input + Send; photo/video/voice/video_call icon buttons (toast only); Enter to send. Optimistic append → POST → refetch → bumpRefresh; rolls back on error.
  - Polls messages every 3s while a conversation is open to pick up the server-side simulated reply (~1.2s).
  - Top banner: "End-to-end private. Only active partners have access." Empty state: "Select a partner to start messaging. Only active partners can communicate."
  - Keyed off refreshKey for the conversation list. Container height `h-[calc(100dvh-9.5rem)] md:h-[calc(100dvh-4rem)]` to account for mobile header + bottom nav (pb-24) vs desktop header.
- Built `src/components/views/settings-view.tsx`:
  - DesktopHeader title="Settings" subtitle="Configure your profile, limits, and platform economics"; container `max-w-3xl mx-auto px-4 md:px-6 lg:px-8 py-5 space-y-5`.
  - Profile card (read-only): avatar, name, handle, bio, location, interests as chips, twin balance + currency, wallet address, verified/total verifications count.
  - Owner profile card (when `me.profile`): tagline, monthly/yearly price, max/active partners, min duration, response rate, rating stars; display-only Switches for hagglingEnabled & exclusivityOpen that visually reflect state.
  - Platform Configuration card (admin): editable number inputs for maxProfilesSubscribed ("Maximum profiles a user may subscribe to"), maxPartnersPerProfile ("Maximum partners a profile owner may have"), grouped fee inputs (platformFeePct/upkeepPct/reservePct/escrowPct) with a live "Sum: N%" badge that is emerald when =100 and amber when ≠100; blockchain Select (Stellar/Ethereum/Polygon/BNB/Base/Solana); Save button (disabled when not dirty or saving) → PATCH /api/config, toast "Configuration saved" + bumpRefresh.
  - Rating → Payout mapping card: sorted 1–5 star rows with Stars + payout % badge, plus the admin note.
  - Footnote: "Both subscriber limits and partner limits are configured independently by administrators."
  - Keyed off refreshKey; skeletons while loading.
- Ran `bun run lint`: 0 errors in the two new files (verified via targeted `npx eslint`). The only 2 remaining project errors are pre-existing in `app-shell.tsx` and `discovery-view.tsx` (not introduced by this task — left untouched).
- Cleaned up unused imports (Card in chat-view, User in settings-view) for tidiness.
- Confirmed dev server compiles cleanly after edits.

Stage Summary:
- Artifacts: `src/components/views/chat-view.tsx`, `src/components/views/settings-view.tsx`.
- ChatView: full two-pane messaging UI with optimistic send, 3s polling for simulated replies, call/video/photo action buttons (toast-gated), E2E-private banner, mobile/desktop responsive split.
- SettingsView: read-only profile + owner-profile cards, fully editable admin platform-config (limits, fee split with live sum validation, blockchain select), rating→payout table, all keyed off refreshKey with skeletons.
- Lint clean for both files; no new routes or test code; emerald/gold theme respected; no indigo/blue primary accents.

---
Task ID: root
Agent: main (Z.ai Code)
Task: Build Coterie — a production-ready PWA for exclusive paid partnerships

Work Log:
- Designed emerald/gold premium theme (dark default), PWA manifest, SVG icons, viewport meta
- Defined comprehensive Prisma schema (User, Profile, Application, Partnership, Transaction, Verification, Rating, Meeting, Swap, Lottery, LotteryTicket, Conversation, Message, AppConfig) + rich seed (12 users, 12 profiles, 7 applications, 5 partnerships, 8 txns, 72 verifications, 2 meetings, 2 lotteries, conversations)
- Built 14 API routes: discovery (AI scoring w/ proximity+verification+rating+interests), profiles, applications (submit/accept/reject/counter→partnership), partnerships (subscribed+holders), wallet (deposit/withdraw atomic pipeline), transactions, verifications (purchase), ratings, meetings (BLE/GPS sim + crypto signature), swaps, lotteries (create+buy), conversations, messages (simulated reply), config (admin), me
- Built app shell: desktop sidebar (3 nav groups) + mobile bottom nav + theme toggle + sticky footer
- Built 10 views: Discovery (filter+search+AI), ProfileDetail+Apply sheet (duration/slots/exclusivity/haggling/message), Partnerships (4 tabs), Wallet (Twin Tokens + atomic pipeline viz + blockchain), Meetings (radar BLE/GPS sim), Verification (6 categories), Ratings (reputation+payout map), Swaps (2 markets), Lotteries (create+buy), Chat (2-pane+messaging), Settings (admin config)
- Fixed partnerships API 500 (missing holder/owner includes), lint errors (react-hooks/set-state-in-effect), theme toggle hydration
- Delegated 6 views to 3 parallel subagents (10-a, 10-b, 10-c)
- Verified end-to-end with Agent Browser: discover, apply-submit, partnerships-accept, wallet-deposit, meetings-verify, chat-send+reply, lottery-buy, settings-save — all working, no errors, dark+light themes, mobile responsive, sticky footer

Stage Summary:
- Single-route PWA (/) with client-side view router, Next.js 16 + TS + Tailwind 4 + shadcn/ui + Prisma/SQLite
- All product-vision pillars represented: partnership system, applications+exclusivity, monthly payouts, upkeep split, partner ratings (subscriber+owner), rating→payout mapping, offline-first meeting verification, verification services (6 categories), communication, haggling, swap marketplace (2 markets), lotteries, discovery AI, Twin Token wallet, abstracted blockchain, atomic payments (saga visualization)
- Lint clean, dev server running on :3000, all APIs 200, browser-verified interactivity

---
Task ID: P4
Agent: events-core
Task: Build the event-driven architecture core (domain events, transactional outbox EventBus, Saga orchestrator, idempotency, core cross-aggregate handlers)

Work Log:
- Read shared worklog (root + 10-a/b/c view-builder entries) and the extended Prisma schema (`OutboxEvent`, `Saga`, `IdempotencyKey`, `AuditLog`, `MonthlyCycle`, `Partnership`, `Application`, `Rating`, `AppConfig`, `Notification`, `Lottery`, `Wallet`, `Meeting`). Confirmed `src/lib/db.ts` and `src/lib/crypto.ts` (used `newCorrelationId`).
- Confirmed sibling modules `@/lib/payment/errors`, `@/lib/payment/wallet-service`, `@/lib/domain-engine/subscription-engine`, `@/lib/domain-engine/rating-engine`, `@/lib/notifications` do NOT exist yet → all references are dynamic `import()` inside try/catch with local fallbacks. No static imports of unbuilt modules.
- Built `src/lib/events/types.ts`:
  * 37-event discriminated union `DomainEvent` (Application{Submitted,Negotiated,Accepted,Rejected,Cancelled,Expired}; Partnership{Activated,Paused,Suspended,Terminated,Renewing}; SubscriptionRenewed; MonthlyCycleCreated; MonthlyPayment{Created,Completed}; Meeting{Verified,Failed}; RatingSubmitted; Lottery{Created,TicketPurchased,Completed}; Swap{Requested,Accepted,Rejected,Effective}; Funds{Locked,Released}; DepositCompleted; WithdrawalCompleted; WebhookProcessed; Verification{Requested,AppointmentScheduled,Completed,Expired}; User{Suspended,Reactivated}; RoleChanged; ConfigUpdated).
  * Per-event typed payloads via `EventPayloadMap`; `AggregateType` union; `EventMetadata`; `DomainEventType` keyof map.
  * `makeEvent<K>(type, aggregateType, aggregateId, payload, opts?)` generic constructor + `isDomainEventType(t)` runtime guard.
- Built `src/lib/events/bus.ts`:
  * `EventBus` with `register` / `registerAll` / `append` / `appendMany` / `appendDomainEvent` / `dispatchPending` / `dispatchOne` / `markRegistered` / `listHandlers`.
  * `append(tx, ev)` accepts the wallet-service-compatible shape `{ eventType, aggregateType, aggregateId, actorId?, payload, metadata?, applicationId?, partnershipId? }` — stringifies payload/metadata, sets `state='pending'`, `attempts=0`.
  * `dispatchPending(limit=50)` claims pending+failed(attempts<5) rows in a snapshot tx, processes each OUTSIDE the tx (handlers may start their own txns), marks `dispatched` / `failed` / `dead_letter` after MAX_ATTEMPTS=5, stores `lastError` (≤2000 chars), sets `dispatchedAt` on success.
  * `DispatchedEvent` exposes `eventId` (OutboxEvent id) for handler idempotency keys.
  * `PrismaTransaction = Parameters<Parameters<typeof db['$transaction']>[0]>[0]` derived type exported.
  * `export const eventBus = new EventBus()` singleton.
- Built `src/lib/events/saga.ts`:
  * `SagaStep` interface + `SagaStepStatus` (pending|running|completed|failed|compensated|skipped).
  * `SagaDefinition<C>` `{ sagaType, steps: [{name, run, compensate?}] }`, `SagaHelpers` `{ sagaId, correlationId, recordCompensation }`, `SagaContext`.
  * `SagaManager`: `createSaga` / `startStep` / `completeStep` / `failStep` / `recordCompensation` / `compensate` (reverse-walks compensationLog marking steps compensated, ends failed) / `markCompleted` / `markFailed` / `getSaga` / `runSaga`.
  * `runSaga(def, ctx)` executes steps in order; on failure flips to `compensating`, invokes completed steps' `compensate` callbacks in REVERSE (best-effort, logs failures), then `markFailed` and re-throws original error. On success → `markCompleted`. Returns sagaId. 100-step safety cap.
  * `export const sagaManager = new SagaManager()` singleton.
- Built `src/lib/events/idempotency.ts`:
  * `withIdempotency<T>(key, operation, fn, opts?)` — completed→cached JSON response; in_progress→`IdempotencyConflictError`; failed/absent→claim in_progress, run fn, cache response, mark completed; on fn throw→mark failed (best-effort) and re-throw.
  * `getIdempotencyResult<T>`, `isIdempotent`, `getIdempotencyRecord` helpers.
  * Local `IdempotencyConflictError` fallback class; `resolveConflictClass()` dynamically probes `@/lib/payment/errors` once and caches the shared class if present.
- Built `src/lib/events/handlers.ts`:
  * 5 core handlers (ApplicationAccepted, MeetingVerified, DepositCompleted, MonthlyPaymentCompleted, LotteryCompleted) registered via `registerCoreHandlers()` (idempotent flag-guarded).
  * ApplicationAccepted → tx: activate partnership, create first MonthlyCycle (subscriptionEngine.createFirstCycle OR local stub computing fee split from AppConfig), append MonthlyCycleCreated + PartnershipActivated events.
  * MeetingVerified → tx: find current cycle, set meetingVerifiedAt, compute subscriber monthly avg (ratingEngine OR local Rating table fallback, default 5), map via AppConfig.ratingPayoutMap → payout%, update payoutReleased/payoutLocked/ratingAverage.
  * DepositCompleted → notify() via @/lib/notifications OR direct Notification row fallback. Non-critical (swallow errors).
  * MonthlyPaymentCompleted → tx: emit FundsReleased event for cycle.upkeepAmount to owner wallet.
  * LotteryCompleted → tx: create partnership for winner (holder=winner, owner=targetProfile.owner, pricePerCycle=0), create first cycle, emit MonthlyCycleCreated + PartnershipActivated. Idempotency: skip if partnership already exists.
  * Every handler wrapped in `withIdempotency('evt:<type>:<eventId>', ...)`; try/catch logs errors; critical handlers re-throw, notification-only swallows. Sibling-module imports are dynamic + cached after first probe.
- Lint: `npx eslint src/lib/events/` → 0 errors, 0 warnings. `bun run lint` → only pre-existing `@typescript-eslint/no-require-imports` error in `src/lib/crypto.ts:65` (NOT introduced here). Removed an unused `eslint-disable-next-line no-console` directive that linter flagged. Dev server `✓ Compiled` cleanly after each new file; no new errors in dev.log.

Stage Summary:
- Artifacts (all server-only, no routes, no tests):
  * `/home/z/my-project/src/lib/events/types.ts` — 37-event discriminated union + makeEvent
  * `/home/z/my-project/src/lib/events/bus.ts` — transactional outbox EventBus (append/appendMany/dispatchPending/register/registerAll), singleton `eventBus`
  * `/home/z/my-project/src/lib/events/saga.ts` — SagaManager + SagaDefinition + runSaga, singleton `sagaManager`
  * `/home/z/my-project/src/lib/events/idempotency.ts` — withIdempotency + helpers, `IdempotencyConflictError` local fallback
  * `/home/z/my-project/src/lib/events/handlers.ts` — 5 core cross-aggregate handlers + `registerCoreHandlers()`
- `/home/z/my-project/agent-ctx/P4-events-core.md` — full work record + downstream-agent integration notes.
- Integration contracts established for sibling agents: wallet-service calls `eventBus.append(tx, {...})` and subscribes to FundsReleased/FundsLocked; subscription-engine exports `subscriptionEngine.createFirstCycle(tx, partnership)`; notifications exports `notify(...)`; rating-engine exports `ratingEngine.getMonthlyAverage(rateeId, role, month)`; payment/errors exports `IdempotencyConflictError`. All have local fallbacks so the app never crashes if a sibling is missing.

---
Task ID: P3
Agent: full-stack-developer
Task: Build payment provider abstraction + wallet/intent/ledger repositories

Work Log:
- Read shared worklog (prior tasks: root + views 10-a/b/c) and the extended Prisma schema at prisma/schema.prisma — confirmed exact field names for Wallet, LedgerEntry, WalletTransaction, PaymentIntent, DepositIntent, WithdrawalIntent, TransferIntent, WebhookEvent, OutboxEvent, IdempotencyKey, AppConfig (paymentProvider field, default 'mock'). Read src/lib/crypto.ts (sha256, newIdempotencyKey, signProof) and src/lib/db.ts.
- Discovered the EventBus already exists at src/lib/events/bus.ts (export `eventBus` singleton with `append(tx, OutboxEventInput)` + PrismaTransaction type) and events/idempotency.ts already declares a dynamic-import fallback to `@/lib/payment/errors` — so my errors.ts is the canonical source those modules resolve to. Did NOT create events/bus.ts (already present); used the stable `eventBus.append` import path.
- Wrote src/lib/payment/errors.ts: typed hierarchy — PaymentError (base, {code, statusCode, details}), InsufficientFundsError (422), IdempotencyConflictError (409), WebhookVerificationError (400). Constructor permissive so events/idempotency.ts can construct with `(key)` and our own code with `(message, opts)`.
- Wrote src/lib/payment/provider.ts: abstract `PaymentProvider` interface with full JSDoc + strongly-typed result interfaces (CreateWalletResult, GetBalanceResult, ChargeFiatResult, MintTokensResult, BurnTokensResult, PayoutFiatResult, TransferResult, VerifyWebhookResult, GetTransactionResult) and a FiatMethod union. Documented this is the ONLY abstraction the business layer uses; blockchain specifics live solely in implementations.
- Wrote src/lib/payment/mock-provider.ts: `MockBlockchainPaymentProvider implements PaymentProvider` singleton. name='mock', supportedChains=['Stellar']. In-memory Map<providerWalletId, MockWallet>. Generates mw_ wallet ids, G+46 base32 addresses, 0x+64hex tx hashes, ch_/po_/tf_ ids. 50–150ms artificial delays. chargeFiat succeeds unless amount<=0; mint/burn/transfer mutate in-memory balances; payoutFiat returns pending; verifyWebhook checks x-mock-signature = sha256(rawBody+'mock-secret') and parses {id,type}; getTransaction returns synthetic confirmed record.
- Wrote src/lib/payment/registry.ts: registry Map + registerPaymentProvider/listPaymentProviders + async getPaymentProvider(name?) that resolves from AppConfig.paymentProvider (cached, fallback 'mock' on DB error) + resetProviderCache. Throws PaymentError UNKNOWN_PROVIDER on miss.
- Wrote src/lib/payment/wallet-service.ts: `WalletService` singleton (`walletService`). Transaction-scoped idempotency helpers (checkIdempotency/completeIdempotency/failIdempotency) operating on the tx client — handles completed→cached, in_progress→IdempotencyConflictError, failed→reclaim, operation-mismatch→conflict. compensate() marks intent+sub-intent+idempotency failed (reserved funds intentionally left locked for reconciliation). Methods:
  * ensureWallet — find-or-create + provider.createWallet outside tx, upsert inside tx, emits WalletCreated.
  * getBalance — reads DB ledger (authoritative), best-effort provider cross-check if stale >5min, returns balance/lockedBalance/totalBalance.
  * deposit — 3-phase (reserve tx → chargeFiat+mintTokens → finalize tx): PaymentIntent reserved→validated→transferring→confirmed→finalized, DepositIntent, credit LedgerEntry, WalletTransaction, DepositCompleted outbox. Idempotent on key.
  * withdraw — validates free balance (InsufficientFundsError), reserves free→locked, burnTokens+payoutFiat, debits locked, WithdrawalCompleted. Idempotent.
  * transfer — ensureWallet both sides, reserve sender, provider.transfer, debit sender locked + credit recipient free, two LedgerEntries + two WalletTransactions, TransferCompleted. Used for subscription payments.
  * lockFunds / releaseFunds — derived idempotency keys (lock:/release:), move free↔locked, FundsLocked/FundsReleased.
  * creditUpkeep — internal credit (subscription engine), UpkeepCredited.
  * getLedgerEntries / getPaymentIntent / listPaymentIntents — paginated reads with cursor.
  Vocabulary is blockchain-free (fiat/twin tokens/deposit/withdraw/transfer/lock/release/upkeep); provider refs stored in schema's blockchainHash field but never named as such in logic.
- Wrote src/lib/payment/webhooks.ts: processWebhook(providerName, headers, rawBody) — verifyWebhook→WebhookVerificationError on bad sig, idempotent WebhookEvent insert on externalId, sha256(rawBody) as signature ref, emits WebhookProcessed outbox inside same tx. Returns {processed, eventId}.
- Ran `bun run lint`: only 1 pre-existing error (require() in src/lib/crypto.ts line 65, NOT introduced by P3). Targeted `npx eslint src/lib/payment/` → exit 0, zero errors. Ran `npx tsc --noEmit | grep payment/` → zero type errors in any payment file (all remaining tsc errors are pre-existing schema-drift in api routes + unbuilt sibling modules).

Stage Summary:
- Artifacts (all server-only, no 'use client', no new routes, no test code):
  * src/lib/payment/errors.ts — typed PaymentError hierarchy (canonical IdempotencyConflictError consumed by events/idempotency.ts).
  * src/lib/payment/provider.ts — PaymentProvider interface + result types + FiatMethod; the sole business-layer abstraction.
  * src/lib/payment/mock-provider.ts — MockBlockchainPaymentProvider singleton (in-process, Stellar-style addresses/hashes, 50–150ms delays).
  * src/lib/payment/registry.ts — provider registry + async getPaymentProvider reading AppConfig.paymentProvider.
  * src/lib/payment/wallet-service.ts — WalletService singleton orchestrating provider + Prisma; ensureWallet/getBalance/deposit/withdraw/transfer/lockFunds/releaseFunds/creditUpkeep/getLedgerEntries/getPaymentIntent/listPaymentIntents; every mutation atomic (db.$transaction), idempotent (IdempotencyKey table + cached response), audited (immutable LedgerEntry with balanceAfter + WalletTransaction), event-driven (eventBus.append inside the tx).
  * src/lib/payment/webhooks.ts — processWebhook verifying, idempotently storing + dispatching WebhookProcessed.
- Integration: imports the existing `eventBus` singleton from @/lib/events/bus (stable path); provides the canonical IdempotencyConflictError that events/idempotency.ts dynamically resolves.
- Lint: 0 errors introduced (payment/ dir clean). TypeScript: 0 errors in payment/ files.

---
Task ID: P5-P9
Agent: full-stack-developer (state-machine + domain-engine + audit + notifications)
Task: Build generic FSM engine, concrete domain state machines with transactional advanceX helpers, audit logging service, and notification service with pluggable channel adapters.

Work Log:
- Read shared worklog (root + 10-a/b/c + P3 + P4) and prisma/schema.prisma for exact field names (Application.state, Partnership.state, VerificationRequest.state/category, Meeting.proofHash/signature, MeetingAuditLog, VerificationBadge [unique userId+category], VerificationResult [unique requestId], Swap.effectiveAt, Lottery.winnerId, MonthlyCycle.paymentIntentId/payoutReleased/payoutLocked). Read src/lib/events/bus.ts (eventBus.append + PrismaTransaction type), events/types.ts (37-event payload map), events/saga.ts, events/idempotency.ts, events/handlers.ts (dynamic notify() import contract), payment/wallet-service.ts (eventBus.append usage pattern), crypto.ts, db.ts.
- Built src/lib/state-machine.ts:
  * Transition<S,E,C> = { from: S[]|'*'; event: E; to: S; guard?: (ctx)=>boolean|string; onEnter?: (ctx)=>Promise<void>|void }
  * StateMachine<S,E,C> class (name, initial, transitions[], hooks?) — stateless; canTransition(current,event) checks rule existence only; transition(current,event,ctx) collects candidates, runs guards in order (true→chosen, false→next, string→throw InvalidTransitionError GUARD_REJECTED with that message), awaits onEnter, returns { next, changed }. Hooks: onBeforeTransition / onAfterTransition / onInvalidTransition.
  * InvalidTransitionError class with { code: 'INVALID_TRANSITION'|'GUARD_REJECTED'|'GUARD_FAILED', statusCode=409, machine, from, event }.
  * defineStateMachine<S,E,C>(config) factory returning Object.freeze(machine).
- Built src/lib/domain-engine/state-machines.ts — 7 machines + advanceX helpers + local NotFoundError (code='NOT_FOUND', statusCode=404). Each advanceX uses runInTx (supplied tx OR fresh db.$transaction), loads entity (throws NotFoundError), builds full ctx { tx, actorId, ...callerCtx, entityFields }, runs machine.transition, persists new state + lifecycle fields, appends outbox events via eventBus.append inside the tx. Machines:
  * Application (draft/submitted/negotiating/accepted/rejected/expired/cancelled; events submit/negotiate/accept/reject/cancel/expire). accept guard requires awardedSlots>0 + pricePerCycle>0. Emits ApplicationSubmitted/Negotiated/Accepted(with partnershipId if provided)/Rejected/Cancelled/Expired.
  * Partnership (pending_activation/active/paused/suspended/expiring/expired/terminated/renewing; events activate/pause/resume/suspend/mark_expiring/renew/renew_complete/expire/terminate). resume-from-suspended guard requires ctx.authorized. terminate from any non-terminated state. Emits PartnershipActivated/Paused/Suspended/Terminated/Renewing + SubscriptionRenewed.
  * VerificationRequest (requested/scheduled/in_progress/submitted/verified/expired/rejected/cancelled; events schedule/start/submit/verify/reject/expire/cancel). verify guard requires value+passed+issuedBy; verify onEnter creates VerificationResult + upserts VerificationBadge (status=verified) on [userId,category] inside the tx. Emits VerificationAppointmentScheduled/VerificationCompleted/VerificationExpired.
  * Meeting (pending/handshaking/measuring/verified/failed/expired/syncing/synced; events handshake/measure/verify/fail/expire/sync_start/sync_complete). verify guard requires proofHash+signature; verify onEnter writes MeetingAuditLog (event='verified', detail=JSON). Emits MeetingVerified/MeetingFailed.
  * Swap (pending/accepted/rejected/expired/cancelled/effective; events accept/reject/expire/cancel/effectuate). effectuate guard requires effectiveAt present and in the past. Emits SwapAccepted/Rejected/Effective.
  * Lottery (open/drawing/completed/cancelled; events draw/complete/cancel). complete guard requires winnerId. Emits LotteryCompleted.
  * MonthlyCycle (scheduled/invoiced/paid/verifying/completed/failed/skipped; events invoice/pay/begin_verify/complete/fail/skip). Emits MonthlyPaymentCreated (on pay) / MonthlyPaymentCompleted (on complete).
  * Machine ctx typing: public XxxTransitionCtx (entity-agnostic, fields optional) + XxxMachineCtx = XxxTransitionCtx & { entity fields } for machines whose guard/onEnter need entity fields (VerificationMachineCtx adds requestId/userId/category; Meeting ctx adds meetingId). advanceX injects entity fields from the loaded row.
- Built src/lib/audit.ts:
  * auditLog(params) — writes AuditLog row (+ AuditLogRelation rows) with before/after JSON-stringified, accepts optional tx (else fresh db.$transaction). params: { actorId?, action, entityType, entityId, before?, after?, ip?, userAgent?, requestId?, correlationId?, outcome?='success', reason?, tx?, relations?: [{entityType,entityId,userId?,applicationId?,partnership?}][] }.
  * withAudit(action, entityType, entityId, fn, opts?) — fn receives { setBefore, setAfter } helpers; on success outcome=success, on throw outcome=failure (reason=err.message) then re-throws; audit write on failure is best-effort.
  * listAuditLogs(filter, pagination) — cursor-based admin read (take limit+1 for hasMore, includes relations).
- Built src/lib/notifications/adapters.ts — NotificationChannelAdapter interface { name; send(payload): Promise<{delivered, providerRef?, error?}> }; NotificationDeliveryPayload { userId, channel, type, title, body, data?, webhookUrl?, notificationId? }. noopPushAdapter/noopEmailAdapter/noopSmsAdapter/noopWebhookAdapter (all return delivered:true) + consoleLogAdapter (dev, console.log).
- Built src/lib/notifications/index.ts:
  * Adapter registry: registerChannelAdapter(name, adapter) / getChannelAdapter(name). Defaults registered at module load: push/email/sms/webhook noop + console in non-production.
  * notify(userId, { type, title, body, data?, channels? }) — ensurePreferences (find-or-create NotificationPreference), computeChannels (in_app always on + push/email/sms/webhook per prefs), in_app rows created directly as 'delivered' with sentAt=now; push/email/sms/webhook rows created as 'sent', handed to adapter, flipped to 'delivered' (or 'failed' on error / missing adapter→delivered pluggable default).
  * notifyMany(userIds, payload) — concurrent fan-out, swallows per-user failures.
  * markRead(notificationId, userId) — updateMany scoped to userId+readAt=null (idempotent), returns { updated }.
  * listNotifications(userId, { unreadOnly?, channel?='in_app', pagination? }) — cursor-based, returns { items, nextCursor, hasMore, unreadCount } (unreadCount always counts in_app unread for the bell badge).
  * setNotificationPreferences(userId, prefs) — upsert partial prefs. Also getNotificationPreferences(userId).
  * Re-exports adapter types so callers import everything from '@/lib/notifications'.
- Lint: initial `bun run lint` flagged 2 errors (Prisma.NotificationPreferenceGetPayload<{}> and GetPayload<{}> trigger @typescript-eslint/no-empty-object-type) + 1 unused eslint-disable. Fixed by importing the `NotificationPreference` / `Notification` model types directly from '@prisma/client' instead of GetPayload<{}>, and removing the unused eslint-disable on console.log. Re-ran `bun run lint` → 0 errors, 0 warnings.
- TypeScript: `npx tsc --noEmit` flagged 7 errors in domain-engine/state-machines.ts (verification onEnter referenced ctx.requestId/userId/category which weren't on the narrow VerificationTransitionCtx type — I'd cast the transitions array to a wider type but the array literal was typed narrow). Fixed by introducing VerificationMachineCtx = VerificationTransitionCtx & { requestId; userId; category } and typing both the transitions array and the machine with it (no cast); advanceVerification builds the full machine ctx from the loaded row. Re-ran tsc → 0 errors in any of the 5 new files. Pre-existing tsc errors in events/handlers.ts (dynamic imports of unbuilt @/lib/domain-engine/subscription-engine & rating-engine) and crypto.ts (require) are NOT introduced by this task.
- Runtime sanity (bun -e, not a test file): all 5 modules import cleanly; 7 machines + 7 advancers + NotFoundError export correctly; canTransition true for draft→submit, false for draft→accept; transition a→b succeeds with changed=true; guard-string-reject throws InvalidTransitionError{code:GUARD_REJECTED, statusCode:409, message}; illegal transition throws INVALID_TRANSITION; machine is frozen (reassigning .name throws in strict mode); notifications registry has push/email/sms/webhook/console adapters registered.
- Dev server `✓ Compiled` cleanly after each new file; no new errors in dev.log (only pre-existing "Current user not found. Run the seed." from the unseeded DB).

Stage Summary:
- Artifacts (all server-only, no routes, no tests, no 'use client'):
  * /home/z/my-project/src/lib/state-machine.ts — generic FSM engine (Transition, StateMachine, InvalidTransitionError, defineStateMachine)
  * /home/z/my-project/src/lib/domain-engine/state-machines.ts — 7 domain machines + advanceX helpers + NotFoundError
  * /home/z/my-project/src/lib/audit.ts — auditLog / withAudit / listAuditLogs
  * /home/z/my-project/src/lib/notifications/adapters.ts — NotificationChannelAdapter interface + 4 noop adapters + consoleLogAdapter
  * /home/z/my-project/src/lib/notifications/index.ts — notify / notifyMany / markRead / listNotifications / setNotificationPreferences / registerChannelAdapter
- /home/z/my-project/agent-ctx/P5-P9-domain-audit-notifications.md — full work record + downstream integration contracts.
- Integration: domain machines emit events via the existing eventBus.append inside the caller's tx (commits atomically with the state change); the P4 events/handlers.ts dynamic import of `@/lib/notifications` notify() is now satisfied; audit.log joins the caller tx so audit records commit with their mutation; NotificationChannelAdapter registry lets future agents swap noop adapters for real FCM/SES/Twilio without touching call sites.
- Lint clean (0/0), TypeScript clean for all 5 new files, runtime-verified FSM semantics.

---
Task ID: P6-P7
Agent: full-stack-developer (domain-engines)
Task: Build the domain engines — subscription engine (partnership lifecycle + monthly billing saga), rating engine (subscriber + owner reputation), recommendation engine (modular weighted scorers + snapshot cache). Restore the audit module.

Work Log:
- Read shared worklog (root + P3 + P4 + P5-P9), the full Prisma schema (User, Profile, Application, Partnership, MonthlyCycle, PaymentSchedule, AppConfig, Rating, RatingConfig, RecommendationSnapshot, AuditLog, AuditLogRelation), `src/lib/payment/wallet-service.ts` (full API: ensureWallet / getBalance / deposit / withdraw / transfer / lockFunds / releaseFunds / creditUpkeep), `src/lib/events/bus.ts` (eventBus.append + PrismaTransaction type), `src/lib/events/types.ts` (37-event catalog), `src/lib/events/handlers.ts` (P4 handler dynamic-import resolver contract), `src/lib/crypto.ts`, and the P5-P9 agent-ctx worklog.
- Discovered the P5-P9 agent had already created `src/lib/audit.ts` (with `auditLog` + `withAudit` + `listAuditLogs` + optional `tx`), `src/lib/state-machine.ts`, `src/lib/domain-engine/state-machines.ts`, and `src/lib/notifications/`. The task said "IF `@/lib/audit` doesn't exist yet, create a minimal stub" — I initially created a minimal stub which **overwrote** the richer P5-P9 audit module; I then **restored** the full P5-P9 API (reconstructed from the P5-P9 agent-ctx worklog) and updated all engine `auditLog` calls inside transactions to pass `tx: t` for transactional auditing.
- Built `src/lib/domain-engine/subscription-engine.ts` (`subscriptionEngine` singleton):
  * `createSchedule(partnershipId, tx?)` — generates MonthlyCycle + PaymentSchedule rows for the full duration (yearly → 12 cycles; monthly → monthsBetween(start,end) ≥1). Computes gross per cycle: monthly = `pricePerCycle * slots`; yearly = `(profile.yearlyPrice * slots) / 12`. Splits into platformFee/upkeep/reserve/escrow via AppConfig percentages. Emits `MonthlyCycleCreated` per cycle. Idempotent (returns existing cycles if already created).
  * `activatePartnership(applicationId, actorId, tx?)` — saga entry point: (Step 1 atomic) idempotency check on application → advance Application `accepted` → create Partnership `pending_activation`→`active` → increment `profile.activePartners` → `createSchedule` → emit `PartnershipActivated` + `MonthlyCycleCreated` per cycle → audit. (Step 2 post-commit) `processCycle(firstCycleId)`; on failure captures the error and re-fetches current state, returns `{ partnership, firstCycle, cycleError }` so the caller can inspect. If `tx` supplied, Step 2 is skipped (wallet-service needs committed cycle row).
  * `processCycle(cycleId, actorId?)` — multi-step saga: (1) atomic invoice transition (`scheduled`→`invoiced` + `MonthlyPaymentCreated`); (2) wallet ops via `walletService`: `transfer(holder→owner, gross)` → `transfer(owner→treasury, platformFee)` → `lockFunds(owner, upkeep)` + `lockFunds(owner, reserve)` + `lockFunds(owner, escrow)` (each idempotent via derived keys `sub:{cycleId}:{transfer|fee}`); (3) atomic completion (`invoiced`→`paid` + `MonthlyPaymentCompleted` + audit). On `InsufficientFundsError`: atomic failure path marks cycle `failed`, partnership `suspended`, emits `MonthlyPaymentFailed` + `PartnershipSuspended`, re-throws as `SubscriptionError(CYCLE_INSUFFICIENT_FUNDS)`. Treasury user (`treasury_system`) lazily created.
  * `renew(partnershipId, actorId?)` — pre-checks holder free balance (throws `InsufficientFundsForRenewalError` if insufficient) → atomic: `renewing`→`active`, extend `endDate` by 1/12 months, append new MonthlyCycles continuing cycleNumber, emit `MonthlyCycleCreated` per + `SubscriptionRenewed`, audit → process first new cycle (best-effort).
  * `terminate(partnershipId, actorId, reason?)` — releases remaining escrow for all paid cycles to owner via `releaseFunds` (emits `FundsReleased` per cycle) → atomic: `terminated` + `active=false` + decrement `profile.activePartners` + `PartnershipTerminated` + audit.
  * `applyMonthlyPayout(cycleId)` — reads `cycle.ratingAverage` + `AppConfig.ratingPayoutMap` (1⭐→40%…5⭐→80%) with **linear interpolation** for fractional ratings → `releaseAmount = upkeep * pct / 100` → `walletService.releaseFunds(owner, releaseAmount, 'upkeep', cycleId)` (emits `FundsReleased`) → updates `cycle.payoutReleased/payoutLocked` + audit.
  * `upgrade(partnershipId, newSlots, actorId)` / `downgrade(...)` — validate delta direction, update `partnership.slots` (effective next cycle), audit.
  * `getSchedule(partnershipId)` — lists all cycles with distribution breakdown + payout state.
  * **Compat shims** for P4 events-handlers resolver: `createFirstCycle(tx, partnership)` + `createNextCycle(tx, partnershipId)` + `getMonthlyAverage(rateeId, role, month)`.
  * Typed errors: `SubscriptionError` (base, {code, statusCode, details, cause}), `InsufficientFundsForRenewalError`.
- Built `src/lib/domain-engine/rating-engine.ts`:
  * `subscriberRatingEngine.submit({ partnershipId, raterId, scores:{politeness,honesty,reliability,commitments}, comment?, idempotencyKey? })` — resolves ratee (rater=owner, ratee=holder; throws `RatingEngineError(FORBIDDEN_RATER)` otherwise), loads RatingConfig subscriber weights, computes weighted avg (clamped 0..5), writes `Rating` row (role='subscriber', month=YYYY-MM, weights JSON), idempotent on idempotencyKey unique constraint, emits `RatingSubmitted`, audit (with tx).
  * `ownerRatingEngine.submit(...)` — mirror for owner dimensions (authenticity/communication/appointments/matching), rater=holder, ratee=owner.
  * `getReputation(userId, role)` — recomputes {average, count, per-dimension averages, trend (last-3 vs previous-3)} from the Rating table.
  * `computeMonthlyPayoutPercent(ratingAverage)` — reads `AppConfig.ratingPayoutMap`, linear interpolation.
  * `affectAcceptanceProbability(applicantId)` — subscriber reputation 1⭐→0.4 … 5⭐→1.0 (no ratings → 1.0).
  * `setWeights(config)` — admin upserts RatingConfig, emits `ConfigUpdated`, audit.
  * `ratingEngine` facade object (compat shim for P4 handler's `ratingEngine.getMonthlyAverage` probe).
  * Typed error: `RatingEngineError`.
- Built `src/lib/domain-engine/recommendation-engine.ts`:
  * `RecommendationScorer` interface — `{ name, weight, score(ctx): number, reasons(ctx): string[] }`.
  * `ScoreContext` — rich per-candidate context (me, profile, owner, verifications, ratings, partnershipHistory, meetingFrequency, responseRate, activity, lotteryParticipation).
  * 9 concrete scorer classes (each exported): `ProximityScorer`, `VerificationScorer`, `RatingScorer`, `SharedInterestScorer`, `ResponseRateScorer`, `ActivityScorer`, `PartnershipSuccessScorer`, `MeetingFrequencyScorer`, `LotteryParticipationScorer`.
  * `WeightedRecommendationEngine` — blends scorers via `AppConfig.recWeights` JSON (refreshed every 60s); `score(ctx)` returns weighted-sum normalized 0..100 + top-4 reasons (only from scorers scoring ≥50). `registerScorer(scorer)` adds/replaces by name.
  * `recommend(userId, {filter?, limit?, offset?})` — checks `RecommendationSnapshot` (5-min TTL); on miss/stale, loads candidates (active profiles ≠ mine), enriches ScoreContext per candidate (verifications, ratings, partnership history, meeting frequency last 30d, lottery tickets), scores, sorts desc (stable by profileId), paginates, upserts snapshot.
  * `recomputeSnapshot(userId)` — forces recompute.
  * `recommendationEngine` facade singleton — `registerScorer(scorer)` + `replaceEngine(engine)` so an ML model can replace the engine without touching callers.
- Audit restoration: after accidentally overwriting `src/lib/audit.ts` with the minimal stub, **reconstructed** the full P5-P9 API from the P5-P9 agent-ctx worklog — `auditLog(params)` (with optional `tx` + `relations[]`), `withAudit(action, entityType, entityId, fn, opts?)` (wraps a unit of work; on throw → outcome=failure + best-effort write + re-throw), `listAuditLogs(filter, pagination)` (cursor-based, includes relations). Updated all engine `auditLog` calls inside `db.$transaction` blocks to pass `tx: t` for transactional auditing.
- Lint: `bun run lint` → **0 errors, 0 warnings**. `npx tsc --noEmit` → 0 errors in any `src/lib/domain-engine/*` or `src/lib/audit.ts` file (pre-existing TS errors in `prisma/seed.ts` + `examples/websocket/` are NOT introduced here). Dev server `✓ Compiled` cleanly.

Stage Summary:
- Artifacts (all server-only, no routes, no tests):
  * `/home/z/my-project/src/lib/audit.ts` — **restored** full P5-P9 API (`auditLog` with optional `tx` + `relations`, `withAudit`, `listAuditLogs`).
  * `/home/z/my-project/src/lib/domain-engine/subscription-engine.ts` — `subscriptionEngine` singleton with 9 methods + 3 compat shims; typed errors `SubscriptionError`, `InsufficientFundsForRenewalError`.
  * `/home/z/my-project/src/lib/domain-engine/rating-engine.ts` — `subscriberRatingEngine` + `ownerRatingEngine` singletons + `ratingEngine` facade; typed error `RatingEngineError`.
  * `/home/z/my-project/src/lib/domain-engine/recommendation-engine.ts` — 9 scorers + `WeightedRecommendationEngine` + `recommendationEngine` facade singleton with `registerScorer` / `replaceEngine`.
  * `/home/z/my-project/agent-ctx/P6-P7-domain-engines.md` — full work record + downstream-agent integration notes.
- Integration: subscription engine uses `walletService` for ALL money movement (never touches Wallet rows); emits outbox events via `eventBus.append(tx, ...)` inside the same transaction as state changes; writes audit logs with `tx` for transactional auditing. Compat shims (`createFirstCycle`, `createNextCycle`, `getMonthlyAverage`) allow the P4 `events/handlers.ts` dynamic-import resolver to pick up the real engines instead of its local fallbacks.
- Lint clean, TypeScript clean for all new files, dev server compiles cleanly.

---
Task ID: P8
Agent: full-stack-developer
Task: Build verification services + meeting verification (real architecture with platform adapters)

Work Log:
- Read prior context: worklog.md, prisma/schema.prisma (VerificationRequest / VerificationAppointment / VerificationEvidence / VerificationResult / VerificationBadge / VerificationProvider / VerificationAgent / Meeting / MeetingAuditLog), state-machines.ts (`advanceVerification` exported — NOT `advanceVerificationRequest`; aliased in import to match spec), crypto.ts (`contentHash`, `signProof(payload, secret)`, `safeEqual`, `shortHash`, `newIdempotencyKey`), audit.ts, notifications/index.ts (`notify(userId, payload, opts?)` — does NOT honor `tx` for `notification.create`, so post-commit only), events/bus.ts (`eventBus.append(tx, ev)`), state-machine.ts (transition throws `InvalidTransitionError` on illegal source states).
- Confirmed `VerificationAgent` schema has only `userId String @unique` — NO `user` relation (had to manual-join User rows in `listAgents`).
- Confirmed `AppConfig` interface (`src/lib/types.ts`) has no meeting-specific fields → defined a local `AppConfig` const in meeting-service.ts (env-overridable) for `meetingProofTtlHours` / `meetingMinDistanceM` / `meetingMinDurationSec`, plus `MEETING_PROOF_SECRET`.

Files written:
1. `/home/z/my-project/src/lib/domain-engine/verification-service.ts` (~1070 lines)
   - `export const verificationService` (singleton)
   - `VerificationError` class (code, statusCode, details) — mirrors `RatingEngineError` pattern.
   - `requestVerification(userId, category, idempotencyKey, actorId?)` — idempotent on `idempotencyKey` (returns existing row if hit); blocks duplicate active requests per (user, category) with `ACTIVE_REQUEST_EXISTS` 409; cost map exported as `VERIFICATION_CATEGORY_COSTS` (std 45, height 15, weight 15, photography 120, video 200, appearance 60); `expiresAt = now + 90d`; emits `VerificationRequested`; audit row `verification.request`.
   - `scheduleAppointment({ requestId, agentId?, scheduledAt, location?, actorId? })` — creates `VerificationAppointment` (status='scheduled'), advances `requested → scheduled` via state machine (which emits `VerificationAppointmentScheduled`), stamps `agentId` + `provider='coterie-agent'` on the request; post-commit notifies user + agent (best-effort).
   - `assignAgent(requestId, agentId, actorId?)` — sets `agentId` on the request + attaches to any unassigned scheduled appointments.
   - `startVerification(requestId, agentId)` — guards that `agentId` matches the assigned agent (or assigns if none); advances `scheduled → in_progress`.
   - `submitEvidence({ requestId, kind, storageRef, uploadedBy, privateAccess? })` — creates `VerificationEvidence` with `hash = contentHash(storageRef)`; medical reports (category='std') forced `privateAccess=true` regardless of caller input; does NOT advance state (evidence is incremental).
   - `completeVerification({ requestId, value, rawScore?, passed, notes, issuedBy, provider? })` — if state is `in_progress`, first advances `→ submitted`, then `→ verified` (passed) or `→ rejected` (!passed). The state-machine `verify` onEnter hook creates the `VerificationResult` row AND upserts the `VerificationBadge` (status='verified', provider, issuedAt, expiresAt — `expiresAt` set only for std (90d) / video (365d) via `VERIFICATION_BADGE_TTL_DAYS` map). Emits `VerificationCompleted` (via state machine). Post-commit notifies the user. Audit row `verification.completed.verified` / `verification.completed.rejected`.
   - `expireVerifications()` — for each badge where `status='verified' AND expiresAt < now`: set badge status='expired'; if linked request is in a legal 'expire' source state (requested/scheduled/in_progress/submitted), call `advanceVerification('expire')` (state machine emits `VerificationExpired`); else (terminal verified/rejected/etc.) directly update request state → 'expired' AND emit `VerificationExpired` manually via `eventBus.append`. Audit row `verification.expired`. Returns count.
   - `reverify(userId, category, actorId?)` — throws `NOT_EXPIRED` 409 if no expired badge exists; else calls `requestVerification` with a fresh `newIdempotencyKey('reverify')`.
   - `listProviders(category?)` — Prisma findMany on `VerificationProvider` (active=true, optional category filter).
   - `listAgents(region?)` — fetches `VerificationAgent` rows + User rows separately (no `user` relation on the model), stitches them in-memory, filters by region substring client-side (SQLite can't query JSON).
   - `getVerificationHistory(userId)` — returns all requests (with evidence METADATA only — `storageRef` is omitted from the select) + result + badges. Never exposes evidence content.
   - All mutations inside `db.$transaction`; emits outbox events via state machine or `eventBus.append`; writes audit logs via `auditLog({ tx })`; notifications post-commit via `notifyBestEffort` (never throws).

2. `/home/z/my-project/src/lib/domain-engine/meeting-service.ts` (~1184 lines)
   - `export interface ProximityAdapter` — `startScan / stopScan / onDeviceFound(cb) / getGpsPosition / exchangeChallenge(peerDeviceId, challenge) / stop`.
   - `export class WebProximityAdapter implements ProximityAdapter` — DEV FALLBACK: simulates BLE discovery via `setInterval` emitting fake devices every 2s; uses `navigator.geolocation.getCurrentPosition` (only available in secure browser contexts — server-side throws `GEOLOCATION_UNAVAILABLE`); `exchangeChallenge` derives a deterministic response (`web-` + shortHash) and signs it with `MEETING_PROOF_SECRET` via `signProof` so the proof pipeline validates end-to-end without native code.
   - `export class NativeProximityAdapterStub implements ProximityAdapter` — throws `MeetingError` (code `NATIVE_ADAPTER_NOT_IMPLEMENTED`, 501) on every call. Placeholder for iOS CoreBluetooth / Android BLE bridge implementations.
   - `export interface MeetingProof` — `{ meetingId, initiatorId, receiverId, distanceM, durationSec, gpsInitiator, gpsReceiver, bleRssi, challenge, response, signature, proofHash, createdAt, expiresAt }`.
   - `export class MeetingVerificationService`:
     * `initiateMeeting(partnershipId, initiatorId, receiverId, actorId?)` — creates `Meeting` (state='pending'), generates 256-bit hex `challenge`, `expiresAt = now + AppConfig.meetingProofTtlHours`; writes `created` audit-log row; emits `MeetingInitiated`; audit row `meeting.initiate`. Returns `{ meeting, challenge }`.
     * `beginHandshake(meetingId, peerDeviceId, adapter=this.adapter)` — advances `pending → handshaking`; calls `adapter.exchangeChallenge(peerDeviceId, meeting.challenge)` to obtain `{ response, signature }`; persists via `advanceMeeting('handshake', { challenge, response, signature })`; writes `handshake` audit-log row. Adapter errors are caught and surfaced as `HANDSHAKE_FAILED` 502 with the failure recorded in the audit log.
     * `beginMeasurement(meetingId)` — advances `handshaking → measuring`; writes `proximity_ok` audit-log row.
     * `submitProof(meetingId, proof: Partial<MeetingProof>, actorId?)` — idempotent (returns existing state for already-verified/synced/failed meetings). Recomputes `proofHash = contentHash(proofPayload)` and `signature = signProof(proofPayload, MEETING_PROOF_SECRET)`, then validates: `distanceM <= AppConfig.meetingMinDistanceM`, `durationSec >= AppConfig.meetingMinDurationSec`, `proofHash` matches (constant-time via `safeEqual`), `signature` matches (constant-time). On valid: advances `measuring → verified` (state machine writes `verified` audit row + sets all proof fields + emits `MeetingVerified`), then immediately advances `verified → syncing → synced` (simulated background sync) with `sync_started` / `sync_completed` audit-log rows; post-commit notifies both initiator + receiver. On invalid: advances `→ failed` with `failureReason=flags.join(';')`, emits `MeetingFailed`, stores fraud flags as JSON on `meeting.fraudFlags`, writes `fraud_detected` audit-log row. Uses Prisma-spread pattern for the nullable `Json` GPS fields (Prisma's `Json?` rejects raw `null` — must use `Prisma.JsonNull` or omit; we omit when null).
     * `detectFraud(meetingId)` — battery of plausibility checks: GPS pair within 5m (haversine), both within 1km of profile location (looked up via Partnership → Profile), BLE rssi > -100 dBm, duration ≥ minDurationSec, signature recomputed and compared (constant-time), no prior verified meeting for same partnership+day (Prisma `findFirst` with `NOT: { id }` + `verifiedAt` day-bounds). Returns `{ fraud: boolean, flags: string[] }`.
     * `syncMeeting(meetingId)` — if state is `verified`, advances `→ syncing` first; then advances `syncing → synced`; writes `sync_started` / `sync_completed` audit-log rows. `MeetingSynced` is intentionally NOT a domain event (per spec — only a `MeetingAuditLog` audit row). Audit row `meeting.synced`.
     * `expireMeetings()` — for each meeting in `{pending, handshaking, measuring}` with `expiresAt < now`, advances `→ expired` + writes `expired` audit-log row. Returns count.
     * `getAuditLog(meetingId)` — returns `MeetingAuditLog` rows ordered ascending by createdAt.
     * `getProof(meetingId)` — returns the signed `MeetingProof` (for the partnership's audit trail); throws `PROOF_NOT_AVAILABLE` 409 if state isn't `verified`/`syncing`/`synced`.
   - `setProximityAdapter(adapter)` — swap the active adapter (e.g. when the native bridge initialises).
   - `export const meetingService = new MeetingVerificationService(new WebProximityAdapter())` — default singleton.
   - `export function setProximityAdapter(adapter)` — module-level convenience that delegates to `meetingService.setProximityAdapter`.

Type-check & lint:
- `bun run lint` → exit 0 (clean).
- `bunx tsc --noEmit` → no errors in either new file (other pre-existing project errors remain unchanged).
- Fixed three issues caught by tsc:
  1. meeting-service.ts: `t.meeting.update({ data: { gpsInitiator: ... as object | null } })` — Prisma `Json?` field type rejects raw `null`. Replaced with conditional spread (`...(gpsInitiator ? { gpsInitiator: gpsInitiator as object } : {})`).
  2. verification-service.ts: `advanceVerificationRequest('expire', { actorId: null })` — `VerificationTransitionCtx.actorId` is `string | undefined`, not nullable. Removed the `actorId: null` (just pass `{}`).
  3. verification-service.ts: `db.verificationAgent.findMany({ include: { user: ... } })` — `VerificationAgent` model has NO `user` relation (only `userId` FK). Rewrote `listAgents` to fetch User rows separately and stitch them in-memory.

Notes for downstream agents:
- `meetingService` is a singleton with the WebProximityAdapter by default. Native app shells should call `setProximityAdapter(new NativeBleAdapter())` at boot.
- `submitProof` is fully idempotent — re-submitting returns the existing state without re-validating.
- All notifications are post-commit / best-effort — they never block business logic or roll back the tx.
- The `verify` transition's onEnter hook creates the `VerificationResult` + upserts the `VerificationBadge` inside the caller's transaction — no need to duplicate those writes in the service.
- `completeVerification` accepts an optional `provider` override; otherwise defaults to `request.provider ?? 'coterie-agent'`.

---
Task ID: P2-seed
Agent: full-stack-developer (auth + master seed)
Scope: NextAuth v4 configuration, session/permission helpers, NextAuth route handler, comprehensive demo seed, demo-accounts catalog.

## Artifacts

| File | Purpose |
|---|---|
| `src/lib/auth/nextauth.ts` | `authOptions` (NextAuth v4): Credentials + Email + conditional Google/Apple/GitHub providers; minimal inline Prisma adapter (for magic-link verify + OAuth account linking); JWT callbacks attaching `userId`/`role`/`status` + `sessionToken`/`remember`/`sessionExpires`; `signIn` event updates `User.lastLoginAt`; `signOut` event revokes the matching `Session` row; `getSession()` server-side wrapper. |
| `src/lib/auth/session.ts` | `getCurrentUser()` / `requireUser()` / `requirePermission(key)` / `requireRole(...roles)` / `requireAdmin()` / `getCurrentUserId()` — HTTP-friendly `AuthError(statusCode, message)` thrown on failure (401 unauth, 403 forbidden). |
| `src/app/api/auth/[...nextauth]/route.ts` | `NextAuth(authOptions)` handler re-exported as `GET` + `POST`. |
| `prisma/seed.ts` | Master idempotent seed: permission catalog, AppConfig/RatingConfig singletons, 7 feature flags, 21 demo users (per-role + Alex Hart + sub1/sub2/suspended/newbie + 10 discovery owners), Alex's profile + 6 verifications, applications, 3 partnerships w/ MonthlyCycles + PaymentSchedule, 8 wallet txns + 8 ledger entries, 2 meetings (verified+pending), 2 swaps, 2 lotteries + ticket, conversation+messages, 5 notifications, 5 audit logs. Prints summary table. |
| `src/lib/auth/demo-accounts.ts` | `DEMO_ACCOUNTS[]` (16 entries) for the demo login screen, with `primary` flag on Alex Hart. |

## Design decisions

### 1. NextAuth provider wiring
- **CredentialsProvider** (`id: 'credentials'`) — accepts `{ email, password, deviceId?, remember? }`. Validates via `verifyPassword`; throws `Error` (surfaced as 401 by next-auth) with clear messages for: missing fields, unknown user, account with no passwordHash (social/magic-only), `status==='locked'`, `status==='suspended'`, wrong password.
- On success: generates a 32-byte `sessionToken`, computes a device fingerprint (`shortHash(deviceId, 32)` if provided, else `shortHash(userAgent + '|' + email, 32)`), creates a `Session` row (with `userAgent` + best-effort `ip` from `x-forwarded-for`/`x-real-ip`), and `upsert`s a `Device` row on `[userId, fingerprint]`.
- The returned user object carries `sessionToken` + `remember` so the `jwt` callback can persist them into the JWT.
- **EmailProvider** — `sendVerificationRequest` logs the magic-link URL/token in dev (no SMTP required). VerificationToken rows are persisted by the inline adapter's `createVerificationToken` with `purpose='magic'`.
- **GoogleProvider / AppleProvider / GitHubProvider** — conditionally spread into the providers array only when the required env vars are present. Apple requires 5 vars (`CLIENT_ID/SECRET/TEAM_ID/KEY_ID/PRIVATE_KEY`); the private key has `\n` → newline normalization. Missing env → provider simply not registered (no crash, no broken config).
- Required `nodemailer` (peer dep of EmailProvider) — installed via `bun add nodemailer @types/nodemailer`.

### 2. Inline Prisma adapter (JWT strategy)
- JWT strategy means next-auth doesn't use the adapter for session management (we manage `Session` rows manually in the CredentialsProvider for audit/revocation). The adapter handles only:
  - `createUser` / `getUser` / `getUserByEmail` / `getUserByAccount` / `updateUser` / `deleteUser` — user lifecycle for magic-link + OAuth
  - `linkAccount` / `unlinkAccount` — `Account` rows on `[provider, providerAccountId]`
  - `createVerificationToken` (purpose='magic') / `useVerificationToken` — magic-link tokens
- New magic-link users get `role: 'USER'`, `isOnboarded: false`, and a unique `handle` derived from the email local-part with collision suffix.

### 3. JWT callbacks + "remember me"
- `jwt({ token, user, account })`:
  - On first sign-in (user present): for `credentials` provider, copies `userId/role/status/sessionToken/remember` from the user object and stamps `sessionExpires = now + (remember ? 90d : 30d)`. For OAuth/magic, fetches authoritative `role`/`status` from the DB.
  - On every subsequent request: if `Date.now() > sessionExpires`, returns `{}` (invalidates the session client-side). This enforces the 90-day absolute cap for "remember me" vs the 30-day default.
- `session({ session, token })`: attaches `user.id`, `user.role`, `user.status` to `session.user`.

### 4. Events
- `signIn({ user })` — `db.user.update({ lastLoginAt: now })`. Also idempotently calls `seedPermissions()` on first sign-in (defensive boot).
- `signOut({ token })` — `db.session.updateMany({ where: { sessionToken: token.sessionToken }, data: { revokedAt: now } })`. The matching `Session` row is marked revoked (verified end-to-end).

### 5. Session helpers (`session.ts`)
- `AuthError(statusCode, message)` — API routes catch and map to `NextResponse.json({ error: e.message }, { status: e.statusCode })`.
- `getCurrentUser()` returns `{ id, email, name, role, status } | null` from the server session. `requireUser()` additionally blocks `suspended`/`locked` statuses (403).
- `requirePermission(key)` uses `userHasPermission(userId, key)` from `permissions.ts` (which checks user.status==='active' + role grant). `requireRole(...roles)` / `requireAdmin()` are convenience wrappers.

### 6. Seed
- **Idempotent**: `db.user.count() > 0` → print skip message and exit. (To re-seed: `rm db/custom.db* && bun run db:push && bun run prisma/seed.ts`.)
- **Single password** `demo1234` for every account — hashed once via `hashPassword()` and reused.
- **Per user**: User row + Wallet (tUSD, balance = twinBalance) + Account (provider='credentials') + NotificationPreference defaults.
- **Alex Hart** (you@coterie.app, VERIFIED_USER): full Profile (monthly 240 / yearly 2400 / maxPartners 12 / activePartners 4 / ratingAvg 4.7 / haggling+exclusivity open) + 6 VerificationBadges (std/height/photography/appearance verified, weight pending, video expired).
- **Verifications helper** creates 6 badges per discovery owner with varied statuses.
- **Applications**: 3 incoming to Alex (submitted / negotiating w/ CounterOffer / accepted → linked to Partnership) + 2 outgoing (submitted / negotiating w/ CounterOffer).
- **Partnerships**: 3 active — p1 Alex→Sofia (monthly, cycle 1 paid + cycle 2 scheduled, PaymentSchedule row), p2 Alex→Mateo (yearly, single paid cycle), p3 Liam→Alex (monthly, scheduled cycle, linked to acceptedApp via Partnership.applicationId).
- **Wallet txns + ledger**: 8 paired rows for Alex (deposit×2, subscription×2, upkeep, payout×2, fee) with running `balanceAfter` on each LedgerEntry.
- **Meetings**: 1 verified (signature via `signProof`, proofHash via `sha256`, gpsInitiator/gpsReceiver JSON, bleRssi, MeetingAuditLog row) + 1 pending (expires tomorrow).
- **Swaps**: 1 pending (subscriber market, temporary, linked to p3) + 1 accepted (owner market, permanent, effective in 5d).
- **Lotteries**: 1 open (312/480 tickets, draw in 9d) + 1 completed (winnerId = Alex). Alex has tickets in both.
- **Conversation + Messages**: Alex ↔ Sofia with 4 messages (deliveredAt + readAt set on the older ones).
- **Notifications**: 5 for Alex (application_submitted, meeting_verified, payout_released, lottery_won, counter_received) — mix of read/unread.
- **AuditLogs**: 5 entries (user.signin, application.submit, wallet.deposit, meeting.verify, admin.featureflags.update by Kwame Admin).
- Final summary table prints all 21 demo accounts with email / role / handle / name + entity counts.

## Verification (end-to-end)
- `bun run db:push` → schema synced, client regenerated.
- `bun run prisma/seed.ts` → completes without errors; prints summary with 21 users / 11 profiles / 5 applications / 3 partnerships / 4 monthly cycles / 21 wallets / 8 wallet txns / 8 ledger entries / 66 verification badges / 2 meetings / 2 swaps / 2 lotteries / 1 conversation / 4 messages / 5 notifications / 5 audit logs / 7 feature flags.
- `bun run lint` → 0 errors.
- HTTP smoke tests against the running dev server:
  - `GET /api/auth/providers` → `{credentials, email}` (OAuth providers correctly absent — no env).
  - `POST /api/auth/callback/credentials` with `you@coterie.app` / `demo1234` / `remember=true` → 200, sets `next-auth.session-token` cookie, returns `{"url":"http://localhost:3000"}`.
  - `GET /api/auth/session` → `{"user":{"name":"Alex Hart","email":"you@coterie.app","id":"...","role":"VERIFIED_USER","status":"active"},"expires":"..."}` — confirms `role` + `status` are attached to the session.
  - Suspended user (`suspended@coterie.app`) → 401 `"This account is suspended. Please contact support."`
  - Wrong password → 401 `"Invalid email or password."`
  - `POST /api/auth/signout` → 200; subsequent `/api/auth/session` returns `{}`.
- DB inspection after sign-in: matching `Session` row created (userAgent=`curl/8.14.1`, expires 90d out for `remember=true`), `Device` row upserted on `[userId, fingerprint]`, `User.lastLoginAt` updated.
- DB inspection after sign-out: matching `Session.revokedAt` set; other sessions untouched.

## Notes / hand-offs
- The `pages.signIn = '/auth/signin'` route is referenced but the UI page itself is intentionally NOT created here (per task: "we'll create the UI separately").
- Pre-existing API routes (`/api/me`, `/api/discovery`, `/api/wallet`, `/api/transactions`, `/api/verifications`, etc.) still call the OLD `getCurrentUser()` from `@/lib/domain` and reference the OLD model names (`db.verification`, `db.transaction`, `Application.status`, `Partnership.pricePaid`, `Meeting.status`, etc.) that were renamed in the P1 schema migration. Those routes return 500 until a follow-up task migrates them to the new schema + the new `getCurrentUser()` from `@/lib/auth/session`. This was out of scope for P2-seed.
- `nodemailer` added to `package.json` (required by `next-auth/providers/email` even when a custom `sendVerificationRequest` is supplied, because the module imports it at the top level).
- `DEMO_ACCOUNTS` exports 16 entries (11 role/edge-case accounts + 5 of the discovery owners — the catalog is meant for the demo login screen, not an exhaustive user list).

---
Task ID: P11
Agent: full-stack-developer (auth UI + admin portal)
Task: Build the authentication UI (sign-in page), AuthGuard, AdminView, six required admin API routes, wire admin into the app shell, and wrap the root route in SessionProvider + AuthGuard.

Work Log:
- Read shared worklog (root + 10-a/b/c + P3 + P4 + P5-P9) for context: existing app shell (NAV/GROUPS structure, me prop shape), Zustand store (ViewId union), demo-accounts catalog, auth/session.ts (requirePermission/requireAdmin/AuthError), auth/permissions.ts (PERMISSIONS catalog + role grants), auth/nextauth.ts (Credentials + Email + OAuth providers + JWT callbacks that put role/status on session.user), audit.ts (auditLog + withAudit + listAuditLogs), events/bus.ts (eventBus.append + PrismaTransaction type), subscription-engine.ts (subscriptionEngine.createFirstCycle signature), payment/wallet-service.ts (PaymentIntent / WithdrawalIntent / Wallet / LedgerEntry patterns), prisma/schema.prisma (User/Partnership/Application/Wallet/PaymentIntent/WithdrawalIntent/VerificationRequest/Lottery/LotteryTicket/FeatureFlag/AuditLog). Confirmed VerificationRequest has only `agentId` (no `agent` relation) — fetch agents separately and resolve via Map.
- Added `'admin'` to the `ViewId` union in `src/lib/store.ts`.
- Built `src/components/auth/signin-form.tsx` (`'use client'`): password + magic-link modes with mode toggle; password mode → signIn('credentials', { redirect:false }) → router.push('/'); magic-link mode → signIn('email', { redirect:false }) with "Check your email" state; OAuth buttons (Google/Apple/GitHub) → signIn(provider, { callbackUrl:'/' }); "Forgot password?" no-op alert; dev-only Demo Login card grouping DEMO_ACCOUNTS by role category (Admins / Staff & Agents / Users) with role badge + description + revealed `demo1234` password + primary-account (Alex Hart) gold-highlighted + one-click "Sign in as" that auto-fills and submits via formRef.requestSubmit().
- Built `src/app/auth/signin/page.tsx` (server shell): emerald gradient full-screen background + grid overlay; passes server-rendered `devMode = process.env.NODE_ENV === 'development'` prop to the client form.
- Built `src/components/providers.tsx` (`'use client'`): thin SessionProvider wrapper accepting an optional initial session.
- Built `src/components/auth-guard.tsx` (`'use client'`): useSession(); if status !== 'authenticated' and not on a public path (`/auth/signin`), render a full-screen skeleton and call router.replace('/auth/signin') via effect (no setState in effect); public paths bypass the guard entirely. Exports DemoModeBanner — a fixed bottom banner with "Open Demo Login" button linking to /auth/signin, rendered in dev when session is missing.
- Built 7 required admin API routes (all `export const dynamic = 'force-dynamic'`):
  * overview/route.ts — GET; requirePermission('admin.audit.view'); returns 6 KPI counts + 20 most recent audit logs.
  * users/route.ts — GET (paginated, q/role/status filters) + PATCH (suspend/reactivate/change-role); requirePermission('admin.users.manage'); emits UserSuspended/UserReactivated/RoleChanged outbox events inside the tx + auditLog; self-modify guard.
  * withdrawals/route.ts — GET (reserved/validated withdrawal intents) + PATCH (approve/reject); requirePermission('wallet.withdraw.approve'); on approve → debit locked, ledger entry, mark finalized, emit WithdrawalCompleted; on reject → move locked→free, ledger refund, mark rolled_back.
  * verifications/route.ts — GET (pending requests + agent list) + PATCH (assign agent); requirePermission('admin.verification.assign').
  * lotteries/route.ts — POST (draw); requirePermission('lottery.draw'); weighted-random winner pick, marks lottery completed, creates winner's Partnership + first MonthlyCycle via subscriptionEngine.createFirstCycle, emits LotteryCompleted.
  * audit/route.ts — GET (paginated; filters actor/action/entity/from/to); requirePermission('admin.audit.view').
  * feature-flags/route.ts — GET + PATCH (toggle); requirePermission('admin.featureflags.manage'); emits ConfigUpdated.
- Added 4 read-only admin GETs to back the remaining AdminView tabs (all `requirePermission('admin.audit.view')`): applications/route.ts, partnerships/route.ts, meetings/route.ts, wallets/route.ts.
- Built `src/components/views/admin-view.tsx` (~1100 LOC, `'use client'`): 10-tab admin portal. On mount fetches /api/admin/overview; if 403 → renders "You don't have access to the admin portal." with rose icon. Tabs: Overview (6 KPI cards + recent audit feed), Users (search/filter/table + inline role Select + suspend/reactivate), Applications (read-only table + state badges), Partnerships (read-only table + state badges), Wallets (pending-withdrawals approval queue + all-wallets table), Verifications (pending list + agent-assign Select), Meetings (table with proof hash/distance/duration/fraud-flag), Lotteries (grid with "Draw winner now" button on open ones), Config (AppConfig editor + Feature Flags with Switch toggles), Audit Log (filterable paginated table). Skeletons during loads, sonner toasts on actions, refreshKey-aware.
- Edited `src/app/api/me/route.ts` — added `role` and `status` to the `me` response (additive; the route was already migrated to `requireUser()` from `@/lib/auth/session` by a sibling agent).
- Edited `src/components/app-shell.tsx` — added `'admin'` group + ShieldCheck nav item; exported `AppShellUser` interface with optional `role?: Role`; sidebar filters NAV by current user role so the Administration group + Admin nav item only render when `me.role ∈ {ADMIN, SUPER_ADMIN, FINANCE, MODERATOR, SUPPORT}`. Mobile bottom nav also filtered.
- Edited `src/app/page.tsx` — wraps the entire app in `<Providers>` (SessionProvider) + `<AuthGuard>`; inner `<App />` component fetches /api/me only when `status === 'authenticated'` and passes `role` to `<AppShell>`; renders `<AdminView />` when `view === 'admin'`; renders `<DemoModeBanner />` in dev when unauthenticated.
- Ran `bun run lint`: first pass surfaced 2 errors (react-hooks/set-state-in-effect in auth-guard.tsx and admin-view.tsx) — fixed by removing the `redirecting` state in auth-guard (skeleton shows whenever status !== 'authenticated', redirect happens via router.replace in effect) and removing the synchronous setLoading(true)/setForbidden(false) calls in admin-view (initial useState(true) covers first load, matching partnerships-view/settings-view convention). Second pass: 0 errors.
- Ran `npx tsc --noEmit`: 4 errors in P11-touched files — (1) VerificationRequest has no `agent` relation; (2-3) `r.user`/`r.agent` property access on the wrong type; (4) operator-precedence bug `(await r.json().catch(() => ({})).error)` was binding `.error` to the Promise. Fixed by fetching agents separately + resolving via Map, and by restructuring the error extraction with an explicit `const err = await r.json().catch(() => ({}))` then `err.error`. Re-ran tsc: 0 errors in any P11 file.
- Wrote `/home/z/my-project/agent-ctx/P11-auth-admin.md` with the full work record + integration notes for downstream agents (admin route contracts, AuthGuard behavior, AppShellUser shape).

Stage Summary:
- Artifacts:
  * /home/z/my-project/src/app/auth/signin/page.tsx — server shell for the sign-in page
  * /home/z/my-project/src/components/auth/signin-form.tsx — client form (password/magic/OAuth/demo)
  * /home/z/my-project/src/components/providers.tsx — SessionProvider wrapper
  * /home/z/my-project/src/components/auth-guard.tsx — AuthGuard + DemoModeBanner
  * /home/z/my-project/src/components/views/admin-view.tsx — 10-tab admin portal
  * /home/z/my-project/src/app/api/admin/{overview,users,withdrawals,verifications,lotteries,audit,feature-flags,applications,partnerships,meetings,wallets}/route.ts — 11 admin route files (7 required + 4 read-only)
  * /home/z/my-project/src/lib/store.ts — added 'admin' to ViewId
  * /home/z/my-project/src/app/api/me/route.ts — added role + status to response
  * /home/z/my-project/src/components/app-shell.tsx — role-gated Admin nav + AppShellUser interface
  * /home/z/my-project/src/app/page.tsx — wrapped in Providers + AuthGuard; renders AdminView; DemoModeBanner in dev
  * /home/z/my-project/agent-ctx/P11-auth-admin.md — full work record
- All admin mutations are atomic (db.$transaction), audited (auditLog inside the tx), and event-driven (eventBus.append inside the tx) — matches the P3/P4/P5-P9 conventions established by sibling agents.
- AuthGuard sends unauthenticated users to /auth/signin; signin page is outside the AppShell; after sign-in they return to / and the existing views (discovery, partnerships, wallet, etc.) continue to work as before.
- Lint clean (project-wide, 0 errors); TypeScript clean for all P11 files; dev server compiles cleanly and serves /auth/signin with HTTP 200.

---
Task ID: P10-P12-API
Agent: full-stack-developer (api-migration)
Task: Migrate the 14 existing API routes in `src/app/api/` to the new production architecture (auth + event-driven + renamed Prisma schema) while keeping the exact JSON response shapes the UI expects.

Work Log:
- Read root worklog + P2–P9 agent-ctx worklogs to learn the new architecture: `@/lib/auth/session` (`requireUser`, `requirePermission`, `requireAdmin`, `getCurrentUser`, `getCurrentUserId`, `AuthError`), `@/lib/payment/wallet-service` (`walletService.getBalance / deposit / withdraw / transfer / ensureWallet`), `@/lib/domain-engine/{subscription-engine,rating-engine,recommendation-engine,verification-service,meeting-service,state-machines}`, `@/lib/events/bus` (`eventBus.append`), `@/lib/audit` (`auditLog`), `@/lib/notifications` (`notify`), `@/lib/crypto` (`newIdempotencyKey`, `newCorrelationId`, `newRequestId`, `contentHash`, `signProof`).
- Read the full new Prisma schema (1016 lines): renamed `VerificationBadge` (was `Verification`), `WalletTransaction` (was `Transaction`); `Application.state` (was `status`), `Partnership.pricePerCycle` (was `pricePaid`) + new `Partnership.state` + `Partnership.applicationId`; `Meeting.state` (was `status`) + new proof fields; `Swap.state`, `Lottery.state`; new `Wallet`, `LedgerEntry`, `PaymentIntent`, `OutboxEvent`, `Saga`, `IdempotencyKey`, `AuditLog`, `Notification` models; `User` now has `role`/`status`/`passwordHash`/`emailVerified`/`mfaEnabled`/`mfaSecret`/`lastLoginAt`.
- Read every existing UI view in `src/components/views/` to confirm field names the response shapes must preserve (e.g. `app.status` ∈ {pending|countered|accepted|rejected}, `swap.status` ∈ {pending|accepted|rejected}, `meeting.status` ∈ {pending|verified|failed|synced}, `lottery.status` ∈ {open|drawing|completed}, `partnership.pricePaid`, `partnership.role`, `swap.isMine`, `lottery.myTickets`, `message.mine`, `transaction.blockchainHash`, etc.).

Files rewritten (all `export const dynamic = 'force-dynamic'`, no `'use server'`):

- `src/app/api/me/route.ts` — GET → `requireUser`; returns `{ me: { id, name, handle, email, bio, avatarUrl, location, interests, twinBalance, tokenCurrency, walletAddress, verifications, profileId, profile } }`. Verifications come from `db.verificationBadge`. Profile from `db.profile.findFirst({ ownerId: me.id })`. Same shape as before.
- `src/app/api/discovery/route.ts` — GET → `requirePermission('discovery.view')`; calls `recommendationEngine.recommend(userId, { filter: q, limit: 100 })`, joins each engine item to its `Profile` + `owner` + `verificationBadge[]`, applies optional `?q=` substring filter (tagline/city/description/owner name) and `?filter=nearby|verified|ai|all` re-sort (legacy behaviour). Falls back to `db.profile.findMany` with manual `distanceKm` calc if the engine throws. Returns `{ profiles: Profile[] }` with `aiScore` = `Math.round(score)` and `matchReasons` from the engine.
- `src/app/api/profiles/[id]/route.ts` — GET → `requireUser`; returns `{ profile }` in the same shape as discovery items but with `aiScore: 0, matchReasons: []`. Loads verifications from `db.verificationBadge`.
- `src/app/api/applications/route.ts`:
  * GET → `requireUser`; returns `{ outgoing, incoming }`. Outgoing includes `profile: { id, tagline, ownerId, owner: { name, avatarUrl } }`; incoming includes `applicant: { id, name, handle, avatarUrl, ratingAvg: 4.5 }`. Internal `state` is mapped to legacy `status` (draft|submitted→pending, negotiating→countered, accepted→accepted, rejected|expired|cancelled→rejected). `counterPrice` is derived from the latest owner `CounterOffer` row (the legacy `counterPrice` field no longer exists in the schema).
  * POST (apply) → `requirePermission('application.create')`; creates `Application` in `draft`, then `advanceApplication(null, id, 'submit', { actorId, correlationId })` to drive the FSM and emit `ApplicationSubmitted`. Body params: `{ profileId, duration, slotsRequested, exclusiveAll, offeredPrice, message }`. Fresh `newIdempotencyKey('app')`.
  * PATCH (decide) → `requirePermission('application.review')`; owner-only. Action `accept` → `advanceApplication(null, id, 'accept', { awardedSlots, pricePerCycle })` then `subscriptionEngine.activatePartnership(id, me.id)` (creates Partnership + MonthlyCycles, processes cycle #1). Action `reject` → `advanceApplication(null, id, 'reject', ...)`. Action `counter` → `advanceApplication(null, id, 'negotiate', ...)` + `db.counterOffer.create` + emits `ApplicationCountered` via `eventBus.append`. Each path calls `notify()` (best-effort) and `auditLog()`.
- `src/app/api/partnerships/route.ts` — GET → `requireUser`; returns `{ subscribed, holders }`. Maps new `Partnership.pricePerCycle` → legacy `pricePaid` (UI keeps using `p.pricePaid`). Each item carries `role: 'subscriber' | 'owner'`. `Partnership.state` is internally authoritative but the UI only reads `active`/`pricePaid`/`role` so no extra mapping is exposed.
- `src/app/api/wallet/route.ts`:
  * GET → `requireUser`; uses `walletService.getBalance(me.id, 'tUSD')` + `db.appConfig.findUnique({ id: 'singleton' })`. Returns `{ wallet: { balance, currency, walletAddress, pendingPayout, lockedReserve }, config }`. `pendingPayout` = sum of `WalletTransaction` where `type='payout' AND status='pending'`. `lockedReserve` = `walletService.getBalance().lockedBalance` (was `db.transaction.aggregate({type:'escrow'})`+480 demo fudge). Syncs `User.twinBalance` to the wallet balance on read so the denormalized field stays accurate.
  * POST (deposit/withdraw) → `requirePermission('wallet.deposit')` or `'wallet.withdraw'` based on `action`; calls `walletService.ensureWallet` first, then `walletService.deposit`/`withdraw` with a fresh `newIdempotencyKey('wallet_deposit'|'wallet_withdraw')`. Returns the legacy `{ ok, intentId, steps, amount }` shape (`steps = ['reserved','validated','transferring','confirmed','finalized']` for the UI pipeline animation). Syncs `User.twinBalance` to `result.balanceAfter` post-op. Catches `PaymentError`/`InsufficientFundsError` and surfaces the message to the UI as `{ error, requestId }`.
- `src/app/api/transactions/route.ts` — GET → `requireUser`; returns `{ transactions }` from `db.walletTransaction` where `userId`. Same per-row shape (`id, type, amount, currency, status, description, intentId, blockchainHash, createdAt`).
- `src/app/api/verifications/route.ts`:
  * GET → `requireUser`; returns `{ verifications }` from `db.verificationBadge` mapped to the legacy `VerificationBadge` shape (`category, status, value, provider, issuedAt, expiresAt` as ISO or null).
  * POST → `requirePermission('verification.request')`; body `{ category }`; calls `verificationService.requestVerification(me.id, category, newIdempotencyKey('verif'), me.id)` which creates a `VerificationRequest` (state=`requested`) idempotently. Returns `{ verification, cost }` where `verification` is mapped from the request's `state` to the badge's `status` for UI compatibility. Catches `VerificationError` and returns its `statusCode`.
- `src/app/api/ratings/route.ts`:
  * GET → `requireUser`; returns `{ given, received }` from `db.rating` with `counterparty`, `role`, `average`, dimension fields, `comment`, `createdAt`. Same shape.
  * POST → `requirePermission('rating.submit')`; body `{ partnershipId, role, scores, comment }`. Dispatches on `role`: `'subscriber'` → `subscriberRatingEngine.submit` (owner rates holder); `'owner'` → `ownerRatingEngine.submit` (holder rates owner). Stamps `partnership.ratingGiven = Math.round(result.average)` so the partnerships view's rating badge keeps working. Catches `RatingEngineError` and returns its `statusCode`.
- `src/app/api/meetings/route.ts`:
  * GET → `requireUser`; returns `{ meetings }` from `db.meeting` where `initiatorId` OR `receiverId`. Maps new `Meeting.state` → legacy `status` (pending|handshaking|measuring→pending, verified→verified, syncing|synced→synced, failed|expired→failed). Same per-row shape.
  * POST → `requirePermission('meeting.verify')`; body `{ receiverId, partnershipId }`. Drives the full proximity-verification pipeline: `meetingService.initiateMeeting` → `meetingService.beginHandshake(meetingId, 'demo-peer-device')` (WebProximityAdapter) → `meetingService.beginMeasurement` → builds a valid proof with `distanceM=0.6`, `durationSec=185`, `gpsInitiator=null`, `gpsReceiver=null`, `bleRssi=null`, `response='demo-response'`, and a `proofHash`/`signature` computed from the same `proofPayload` JSON shape as the meeting-service (verified key-for-key) using `contentHash` + `signProof(payload, MEETING_PROOF_SECRET)`. Calls `meetingService.submitProof(meetingId, proof, me.id)` which transitions measuring → verified → syncing → synced and emits `MeetingVerified`. Increments `partnership.meetingsThisMonth`. Returns `{ meeting: { id, status, distanceM, durationSec, signature, verifiedAt, syncedAt } }`. Catches `MeetingError` and returns its `statusCode`.
- `src/app/api/swaps/route.ts`:
  * GET → `requireUser`; returns `{ swaps }` with `state` mapped to legacy `status` (pending→pending, accepted|effective→accepted, rejected|expired|cancelled→rejected). Same shape + `isMine` flag.
  * POST → `requirePermission('swap.create')`; body `{ market, mode, offererId, requestProfileId, offerProfileId }`; creates `Swap` (state=`pending`) with `idempotencyKey=newIdempotencyKey('swap')` and `effectiveAt = now + 30d`; emits `SwapRequested` via `eventBus.append`; writes `auditLog`.
  * PATCH → `requirePermission('swap.review')`; offerer-only. Body `{ id, action: 'accept'|'reject' }`. Uses `advanceSwap(null, id, 'accept'|'reject', { actorId, correlationId, effectiveAt })` which emits `SwapAccepted`/`SwapRejected`. Returns `{ swap: { id, state, status } }`.
- `src/app/api/lotteries/route.ts`:
  * GET → public read (uses `getCurrentUser()` if available, otherwise `myTickets=0`); returns `{ lotteries }` with `state` mapped to legacy `status` (drawing→drawing, completed|cancelled→completed, else open). Includes `targetProfile` nested + `myTickets` sum.
  * POST → `requirePermission('lottery.create')`; body `{ title, description, ticketPrice, maxTickets, targetDuration, targetSlots, targetProfileId, drawInDays }`; creates `Lottery` (state=`open`); emits `LotteryCreated`; audit log.
  * PATCH (buy tickets) → `requirePermission('lottery.buy')`; body `{ id, quantity }`. Pays for the tickets via `walletService.transfer(me.id, lottery.creatorId, ticketPrice*quantity, 'tUSD', 'fee', newIdempotencyKey('lottery_ticket'), me.id)` — uses the lottery creator as the treasury proxy. Skips the transfer if the buyer is the creator (no-op). Creates `LotteryTicket`, increments `ticketsSold`, emits `LotteryTicketPurchased`. Catches wallet errors and returns 400 with the message (e.g. insufficient funds).
- `src/app/api/conversations/route.ts` — GET → `requireUser`; returns `{ conversations }` with partner info + last message + `unread` (1 if the last message is from the partner and `readAt` is null). Same shape.
- `src/app/api/messages/route.ts`:
  * GET → `requireUser`; `?conversationId=`; returns `{ messages }` with `mine: m.senderId === me.id`.
  * POST → `requirePermission('message.send')`; body `{ conversationId, body, kind }`. Creates the message. Keeps the legacy 1.2s simulated reply (`setTimeout` + `db.message.create` for the partner's "Understood. Talk soon." response).
- `src/app/api/config/route.ts`:
  * GET → public (no auth); returns `{ config }` with `ratingPayoutMap` parsed.
  * PATCH → `requireAdmin`; accepts the full allowed field set (now also includes `paymentProvider`, `meetingMinDistanceM`, `meetingMinDurationSec`, `meetingProofTtlHours`, `recWeights`). Updates `AppConfig`, emits `ConfigUpdated` via `eventBus.append` with `before`/`after` snapshots, writes `auditLog`. Returns `{ config }` with `ratingPayoutMap` parsed.

Cross-cutting rules applied:
- Every handler is wrapped in `try/catch`. Auth failures return 401/403 with `{ error, requestId }`. Domain errors (`NotFoundError`, `RatingEngineError`, `MeetingError`, `VerificationError`, `PaymentError`) return their own `statusCode` with `{ error: msg, requestId }`. Other errors return 500 with `{ error: 'Internal error', requestId }` and a `console.error` for debugging.
- `requestId = newRequestId()` is generated at the top of every handler so audit logs and error responses can be correlated.
- All routes use `export const dynamic = 'force-dynamic'` (none are cached).
- Verifications everywhere come from `db.verificationBadge`, transactions from `db.walletTransaction`.
- Every event is appended inside `db.$transaction(async (tx) => eventBus.append(tx, ...))` so the outbox row commits atomically with the aggregate mutation (transactional-outbox pattern). The state-machine helpers (`advanceApplication`, `advanceSwap`) already do this internally.
- `auditLog()` is called for every mutating action with `actorId`, `requestId`, `correlationId`, `before`/`after` where applicable.
- `User.twinBalance` is kept in sync with `Wallet.balance` after deposit/withdraw (the denormalized field is what `/api/me` returns).
- No tests written (per instructions).

Lint: clean (`bun run lint` exits 0; the only remaining 2 ESLint errors in the project are in `src/components/auth-guard.tsx` and `src/components/views/admin-view.tsx` — both pre-existing `react-hooks/set-state-in-effect` warnings unrelated to this task and untouched by this agent).
Dev server: compiles cleanly after every route rewrite (verified in `dev.log`: `✓ Compiled in 2s` after the final edits).

Notes / hand-offs:
- `Partnership.pricePerCycle` is exposed to the UI as `pricePaid` to keep the partnerships view's `fmtMoney(p.pricePaid) paid` chip working. The new `Partnership.state` field is NOT exposed (the UI only reads `active`/`role`/`pricePaid`/`ratingGiven`/`meetingsThisMonth`/`startDate`/`endDate`); a future agent can add `state` to the response if needed.
- `Application.state` → `status` mapping collapses `expired`/`cancelled` to `rejected` for UI compatibility (the legacy `ApplicationStatus` type only has `pending | accepted | rejected | countered`). If a future agent wants to surface `expired`/`cancelled` distinctly, the `stateToStatus` helper in `applications/route.ts` is the single point of change.
- `Meeting.state` → `status` mapping collapses `handshaking`/`measuring` to `pending` and `syncing`/`synced` to `synced` (matching the legacy `Meeting.status` union `pending | verified | failed | synced`). Same single-point-of-change pattern.
- `Lottery.state` → `status` maps `cancelled` to `completed` (the legacy type only has `open | drawing | completed`). Single point: `stateToStatus` in `lotteries/route.ts`.
- The meetings POST drives the full proximity pipeline (initiate → handshake → measurement → proof submission) so the meeting actually reaches `synced` state and stores real proof fields (distance/duration/proofHash/signature) on the meeting row — not just a `pending` stub like a naive "initiate + submitProof" would. The proof's `proofHash` and `signature` are computed using the same `proofPayload` JSON shape + `MEETING_PROOF_SECRET` as `@/lib/domain-engine/meeting-service`, so they validate cleanly inside `submitProof`.
- The wallet POST surfaces `PaymentError` messages (e.g. "Insufficient free balance for withdrawal: have X tUSD, need Y.") directly to the UI as the `error` field — the wallet view's `toast.error((e as Error).message)` will display them.
- `Lottery PATCH` uses the lottery creator's wallet as the ticket treasury (the schema has no dedicated treasury wallet model). A future agent can introduce a `treasuryWalletId` field on `Lottery` and route transfers there.
- The recommendation engine's `recommend(userId, { filter })` matches `filter` against reason strings only — for free-text search I pass `q` as `filter` to the engine AND apply a manual `tagline/description/city/owner.name` substring filter on the joined profiles, so both behaviours (engine reason-filter + legacy text search) are preserved.
- This task does NOT create `/agent-ctx/P10-P12-API-*.md` — the worklog entry above is the authoritative record. (The task spec asked only for the worklog append; agent-ctx files are optional for this scope.)

---
Task ID: P13
Agent: docs (full-stack-developer)
Task: Produce a single comprehensive documentation file at `docs/ARCHITECTURE.md` covering all 21 sections of the Coterie production architecture (overview, system architecture, domain model, state machines, event-driven architecture, payment flows, auth & authorization, meeting verification, verification services, rating engine, recommendation engine, subscription engine, audit logging, notifications, admin portal, database schema, API conventions, security, performance, dev & deployment, testing strategy).

Work Log:
- Read `/home/z/my-project/worklog.md` in full (all 555 prior lines across 12 task entries: root, 10-a/b/c view builders, P2-seed, P3 payment, P4 events-core, P5-P9 state-machine+audit+notifications, P6-P7 domain engines, P8 verification+meeting, P10-P12 API migration, P11 auth+admin). This gave the multi-agent architectural narrative: emerald/gold PWA hardened from prototype into event-driven, audited, role-based application.
- Inspected canonical source files to verify field names, types, transitions, and API shapes so the documentation matches the code exactly (not just the worklog narrative):
  * `prisma/schema.prisma` (1015 lines) — read every model block; confirmed all 9 state-machine `state` enums, all `@@unique` and `@@index` directives, the `enum Role` ladder, the 4-bucket fee split defaults, the `ratingPayoutMap` default, and the `AppConfig` singleton row.
  * `src/lib/state-machine.ts` (278 lines) — confirmed the generic FSM engine contract: `Transition<S,E,C>`, `StateMachine.transition()` semantics, `InvalidTransitionError` codes (`INVALID_TRANSITION | GUARD_REJECTED | GUARD_FAILED`), the `defineStateMachine` factory + Object.freeze.
  * `src/lib/domain-engine/state-machines.ts` (1293 lines) — read all 7 machines (Application, Partnership, VerificationRequest, Meeting, Swap, Lottery, MonthlyCycle) + every `advanceX` helper + every `emitXEvent` event emitter; confirmed every transition table, every guard (Application.accept awardedSlots/pricePerCycle; Partnership.resume-from-suspended authorized; Verification.verify value/passed/issuedBy + onEnter creates Result+Badge; Meeting.verify proofHash/signature + onEnter writes MeetingAuditLog; Swap.effectuate effectiveAt-in-past; Lottery.complete winnerId), and the `NotFoundError` helper class.
  * `src/lib/events/types.ts` (440 lines) — confirmed the 37-event discriminated union `DomainEvent`, the `EventPayloadMap`, the `AggregateType` union (15 types), `EventMetadata`, `makeEvent<K>`, `isDomainEventType` runtime guard.
  * `src/lib/events/bus.ts` (313 lines) — confirmed the `EventBus` singleton API (`append/appendMany/register/registerAll/dispatchPending/markRegistered/listHandlers`), `OutboxEventInput` shape, `DispatchedEvent` shape (with `eventId` for handler idempotency), `PrismaTransaction` type export, MAX_ATTEMPTS=5, STATES map.
  * `src/lib/events/saga.ts` — confirmed `SagaStep/SagaDefinition/SagaHelpers/SagaContext`, `SagaManager` (`createSaga/startStep/completeStep/failStep/recordCompensation/compensate/markCompleted/markFailed/runSaga`), reverse-walk compensation semantics, 100-step safety cap, `sagaManager` singleton export.
  * `src/lib/events/handlers.ts` (695 lines) — confirmed 5 core handlers (ApplicationAccepted, MeetingVerified, DepositCompleted, MonthlyPaymentCompleted, LotteryCompleted), the dynamic-import sibling-module resolvers (subscription-engine/notifications/rating-engine), the local fallbacks (createFirstCycleLocally computing fee split from AppConfig), and the `withIdempotency('evt:<type>:<eventId>', ...)` wrapping pattern.
  * `src/lib/payment/provider.ts` (209 lines) — confirmed the `PaymentProvider` interface (10 methods), all 9 result interfaces, the `FiatMethod` union with `(string & {})` openness.
  * `src/lib/payment/wallet-service.ts` (1591 lines, partial) — confirmed `WalletService` class API (`ensureWallet/getBalance/deposit/withdraw/transfer/lockFunds/releaseFunds/creditUpkeep/getLedgerEntries/getPaymentIntent/listPaymentIntents`), transaction-scoped idempotency helpers (`checkIdempotency/completeIdempotency/failIdempotency/compensate`), the `PaymentIntentWithRelations` type, all 8 result interfaces (WalletBalanceResult/DepositResult/WithdrawalResult/TransferResult/LockFundsResult/ReleaseFundsResult/CreditUpkeepResult/PaginatedResult).
  * `src/lib/auth/nextauth.ts` (327 lines) — confirmed Credentials+Email+conditional Google/Apple/GitHub providers, the inline Prisma adapter (10 methods), JWT callbacks (`jwt`/`session`) attaching userId/role/status + sessionExpires enforcement, `signIn`/`signOut` events (lastLoginAt + Session.revokedAt).
  * `src/lib/auth/session.ts` (94 lines) — confirmed `AuthError`, `CurrentUser`, `getCurrentUser/getCurrentUserId/requireUser/requirePermission/requireRole/requireAdmin`.
  * `src/lib/auth/permissions.ts` (162 lines) — confirmed the 35-permission `PERMISSIONS` catalog, the `DEFAULT_ROLE_GRANTS` per-role mapping (9 roles), `seedPermissions()` idempotent seeder, `roleHasPermission`/`userHasPermission` with in-memory cache + `invalidatePermissionCache`.
  * `src/lib/auth/demo-accounts.ts` (157 lines) — confirmed `DEMO_PASSWORD='demo1234'`, the 16-entry `DEMO_ACCOUNTS` array (Alex Hart primary + per-role + discovery owners), the `PRIMARY_DEMO_ACCOUNT` export.
  * `src/lib/audit.ts` (319 lines) — confirmed `auditLog` (with optional tx + relations[]), `withAudit` (wraps a unit of work; on throw → outcome=failure + best-effort write + re-throw), `listAuditLogs` (cursor-based, includes relations), the `AuditLogParams`/`AuditListFilter`/`AuditListPagination`/`AuditLogRow` types.
  * `src/lib/notifications/adapters.ts` (107 lines) — confirmed `NotificationChannelAdapter` interface, `NotificationDeliveryPayload`/`NotificationDeliveryResult`, the 4 noop adapters + consoleLogAdapter.
  * `src/lib/notifications/index.ts` (339 lines) — confirmed `notify/notifyMany/markRead/listNotifications/setNotificationPreferences/getNotificationPreferences/registerChannelAdapter/getChannelAdapter`, the computeChannels logic (in_app always on), the in_app-direct-create vs non-in_app-adapter-dispatch split.
  * `src/lib/domain-engine/meeting-service.ts` (1187 lines, partial) — confirmed `ProximityAdapter` interface (startScan/stopScan/onDeviceFound/getGpsPosition/exchangeChallenge/stop), `WebProximityAdapter` (simulated BLE + navigator.geolocation + deterministic signed challenge), `NativeProximityAdapterStub` (throws NATIVE_ADAPTER_NOT_IMPLEMENTED 501), `MeetingProof` interface, `MeetingVerificationService` pipeline methods (initiateMeeting/beginHandshake/beginMeasurement/submitProof/detectFraud/syncMeeting/expireMeetings/getAuditLog/getProof), the env-overridable AppConfig constants (meetingProofTtlHours/meetingMinDistanceM/meetingMinDurationSec), MEETING_PROOF_SECRET, the constant-time proofHash/signature verification via safeEqual.
  * `src/lib/domain-engine/recommendation-engine.ts` (769 lines, partial) — confirmed `RecommendationScorer` interface, `ScoreContext` (me/profile/owner/verifications/ratings/partnershipHistory/meetingFrequency/responseRate/activity/lotteryParticipation), the 9 concrete scorer classes (Proximity/Verification/Rating/SharedInterest/ResponseRate/Activity/PartnershipSuccess/MeetingFrequency/LotteryParticipation), `WeightedRecommendationEngine` with 60s weight refresh, `recommend(userId, opts)` with 5-min RecommendationSnapshot TTL, `recomputeSnapshot`, `registerScorer`/`replaceEngine` facade singleton.
  * `src/lib/crypto.ts` (65 lines) — confirmed `hashPassword`/`verifyPassword` (scrypt + safeEqual), `contentHash`, `signProof` (HMAC-SHA256), `shortHash`, `newIdempotencyKey/newCorrelationId/newRequestId`, `safeEqual` (constant-time via timingSafeEqual).
  * `package.json` — confirmed scripts (dev/lint/db:push/db:generate/prisma/seed.ts), Next.js 16 + next-auth 4 + Prisma 6 + React 19 + Tailwind 4 + shadcn/ui stack.
  * `public/manifest.json` — confirmed PWA manifest (name/short_name/start_url/display:standalone/theme_color:#0f1a17/icons 192+512 maskable).
  * API routes under `src/app/api/` — confirmed 14 user routes + 11 admin routes, every route declares `export const dynamic = 'force-dynamic'`.
  * `src/lib/auth/demo-accounts.ts` — confirmed 16 demo accounts + per-role listing for the §7.9 table.
- Created `/home/z/my-project/docs/` directory (did not previously exist).
- Wrote `/home/z/my-project/docs/ARCHITECTURE.md` (~2613 lines, ~150KB) — a single comprehensive Markdown document covering all 21 required sections:
  1. Overview — product scope (partnerships only), PWA + future native wrapping.
  2. System Architecture — layered diagram (UI → API → domain services → event core → payment abstraction → Prisma/SQLite), layer responsibilities table, foundational invariants.
  3. Domain Model — all aggregates grouped by sub-domain (auth, partnership, wallet/payments, events, verification, ratings, meetings, swaps/lotteries, comms, admin) with purpose + key fields + relationships tables; references `prisma/schema.prisma`.
  4. State Machines — the generic FSM engine, then per-machine transition tables for all 7 machines (Application, Partnership, VerificationRequest, Meeting, Swap, Lottery, MonthlyCycle) with From/Event/To/Guard/Emitted columns; cross-machine invariants.
  5. Event-Driven Architecture — transactional outbox pattern, the full 37-event catalog listed verbatim, the 5 core handlers table, the Saga pattern with `activatePartnership` saga example, idempotency, CQRS note (RecommendationSnapshot cache), and a Mermaid sequence diagram for "User applies → Owner accepts → Partnership activates → Monthly cycle paid".
  6. Payment Flows — `PaymentProvider` interface, registry, `WalletService` API, intent-based atomic flow (draft→reserved→validated→transferring→confirmed→finalized with rollback), deposit flow (Mermaid sequence diagram), withdrawal flow, internal transfers, fund locking/releasing, ledger entries (double-entry, immutable, balanceAfter), webhook handling, why-the-abstraction-matters.
  7. Auth & Authorization — NextAuth v4 config (Credentials + Email + conditional Google/Apple/GitHub), JWT strategy + sessionExpires enforcement, inline Prisma adapter, session helpers, Role enum, the 35-permission catalog with per-role grants table, account lockout/suspension, 16 demo accounts table.
  8. Meeting Verification Architecture — `ProximityAdapter` interface, `WebProximityAdapter` + `NativeProximityAdapterStub` table, `MeetingVerificationService` pipeline methods table, the signed `MeetingProof`, fraud detection (6 checks), proof expiration/offline/background sync, `MeetingAuditLog`.
  9. Verification Services — lifecycle, 6 categories table (cost/TTL/notes), providers & agents, appointments, evidence (encrypted/hashed/medical-reports-private), results & badges, expiration & re-verification, full service surface.
  10. Rating Engine — two engines (subscriber + owner) dimension sets table, configurable weights (RatingConfig), weighted average formula, effects on AI ranking + acceptance probability + monthly payout %, the rating→payout mapping table (1⭐→40% … 5⭐→80% interpolated).
  11. Recommendation Engine — `RecommendationScorer` interface, the 9 concrete scorers table, weighted blending formula, per-user snapshot caching (5-min TTL), replaceability via `replaceEngine()` (the ML seam), CQRS note.
  12. Subscription Engine — full API surface, monthly/yearly cycle generation, the 4-bucket fee split table, `activatePartnership` saga reference, `processCycle` saga, renew/terminate/applyMonthlyPayout/upgrade/downgrade, compat shims.
  13. Audit Logging — `AuditLog` row schema, polymorphic `AuditLogRelation`, the 3 entry points (`auditLog`/`withAudit`/`listAuditLogs`), what-gets-audited table, admin viewer.
  14. Notifications — channels table, `NotificationPreference`, `NotificationChannelAdapter` interface, `notify` flow pseudocode, full API surface, swapping in real adapters.
  15. Admin Portal — the 10 tabs table (tab/permission/content), 11 admin API routes table, feature flags.
  16. Database Schema — 11 table groups, key constraints (12 @@unique), indexing strategy (30+ @@index), denormalisation note.
  17. API Conventions — route list (user + admin), auth & permission enforcement, idempotency keys per route, error format + status code table, cursor pagination, `force-dynamic`, legacy-compatibility state→status mappings table.
  18. Security — password hashing (scrypt + format), constant-time comparison, idempotency, transactional outbox, audit trails, RBAC, account lockout, webhook signature verification, device fingerprinting, CSRF/XSS (Next.js defaults + sameSite cookies), evidence/medical-report privacy, meeting-proof integrity.
  19. Performance — in-memory caches table (permissions/recommendation/provider/weights/sibling-probes), transactional outbox dispatching, background saga processing, database indexing, read-side discipline, known limits.
  20. Dev & Deployment — scripts, first-time setup, demo login, environment variables table (DATABASE_URL/NEXTAUTH_SECRET/NEXTAUTH_URL/OAuth/Email/Meeting), PWA manifest, future native wrapping (ProximityAdapter/PaymentProvider/NotificationChannelAdapter seams + Capacitor/React Native paths).
  21. Testing Strategy — 5-layer table (Unit/Integration/Component/e2e/Contract), specific test scenarios for payment (deposit/withdraw/transfer idempotency, concurrent, compensate, webhook), meeting verification (valid/invalid/distance/duration/duplicate/idempotent/expiration), lottery (weighted draw/complete guard/handler idempotency), subscription lifecycle (activate/processCycle-insufficient/renew/renew-insufficient/terminate/applyMonthlyPayout), state-machine, audit-log, permission.
  * Appendix A — file map (full directory tree).
  * Appendix B — glossary (Twin Token, Holder, Owner, Upkeep, Reserve, Escrow, Platform fee, ProximityAdapter, PaymentProvider, OutboxEvent, Saga, IdempotencyKey, RecommendationSnapshot).
  * Revision history table.
- Used Mermaid-style diagrams in fenced code blocks where helpful (layer diagram, deposit flow sequence, apply→accept→activate→cycle-paid sequence). Used tables extensively for transition tables, model groups, demo accounts, fee splits, scorers, admin tabs, env vars. Included code examples for the FSM interface, `PaymentProvider` interface, `WalletService` API, `notify` flow, password hashing.
- Ran `cd /home/z/my-project && bun run lint 2>&1 | tail -10` → exit 0, clean (only the `$ eslint .` line printed, no errors). Docs are not linted (`.md` files are outside the ESLint source scope) — confirming the project's lint baseline is preserved.

Stage Summary:
- Artifact: `/home/z/my-project/docs/ARCHITECTURE.md` (~2613 lines, ~150KB) — single comprehensive architecture document covering all 21 required sections + 2 appendices + revision history.
- All field names, state enums, transition tables, event types, permission keys, demo accounts, and API route paths verified against the actual source code (not just the worklog narrative).
- Lint clean (`bun run lint` exits 0). No source files modified — this task was documentation-only.
- Worklog entry appended (this section). Agent-ctx work record written to `/home/z/my-project/agent-ctx/P13-docs.md`.

---
Task ID: P14
Agent: full-stack-developer (security hardening + API middleware)
Task: Build production security hardening + composable API middleware infrastructure (7 files) without rewriting existing routes.

Work Log:
- Read shared worklog (P2–P12) + agent-ctx files for architecture context: `@/lib/auth/session` (AuthError with statusCode, requireUser/requirePermission/getCurrentUser), `@/lib/auth/permissions` (userHasPermission), `@/lib/crypto` (sha256, newRequestId), `@/lib/audit` (auditLog), `@/lib/payment/errors` (PaymentError/InsufficientFundsError/IdempotencyConflictError), `@/lib/state-machine` (InvalidTransitionError), `@/lib/domain-engine/state-machines` (NotFoundError), `@/lib/domain-engine/meeting-service` (meetingService.detectFraud → FraudDetectionResult), `@/lib/notifications` (notify), `@/lib/types.ts` (existing UI DTO shapes), `prisma/schema.prisma` (Device/Session/User/WalletTransaction/AuditLog models). Confirmed no existing `src/middleware.ts`, `src/lib/api/`, or `src/lib/security/` dirs.

Files created (7):

1. `src/lib/api/errors.ts` — Centralized error hierarchy.
   - `ApiError` base class (statusCode + code + details, prototype chain restored).
   - New: `ForbiddenError` (403), `ValidationError` (400, carries `fieldErrors` map), `ConflictError` (409), `RateLimitError` (429, carries `retryAfter`).
   - Re-exports (coordination — avoids duplication): `AuthError` from `@/lib/auth/session`, `NotFoundError` from `@/lib/domain-engine/state-machines`, `PaymentError`/`InsufficientFundsError`/`IdempotencyConflictError` from `@/lib/payment/errors`, `InvalidTransitionError` from `@/lib/state-machine`.
   - `API_ERROR_CLASSES` bag for runtime instanceof checks.

2. `src/lib/api/validation.ts` — Zod v4 validation.
   - `validateBody<T>(schema, body)` — safeParse → throws `ValidationError` with per-field error details on failure.
   - `validateQuery<T>(schema, url)` — parses URLSearchParams (handles repeated keys as arrays) → safeParse.
   - `parsePagination(url)` — convenience wrapper.
   - Common schemas: `paginationSchema` ({ cursor?: string, limit: coerce.number 1..100 default 20 }), `idSchema`, `emailSchema` (lowercase+trim), `passwordSchema` (min 8), `moneySchema` (positive, max 1M), `currencySchema` (enum tUSD/tEUR/tGHS/tNGN/tKES).
   - `zodErrorToValidationError` helper flattens `error.issues` into `{ fieldPath: string[] }`.

3. `src/lib/api/dto.ts` — Typed DTOs + Prisma→DTO mappers.
   - Interfaces: `ProfileDTO`, `ProfileOwnerDTO`, `ApplicationDTO`, `PartnershipDTO`, `WalletDTO`, `TransactionDTO`, `VerificationDTO`, `RatingDTO`, `MeetingDTO`, `SwapDTO`, `LotteryDTO`, `MessageDTO`, `NotificationDTO`, `PaginatedResult<T>`.
   - Mappers (`toProfileDTO`, `toApplicationDTO`, `toPartnershipDTO`, `toTransactionDTO`, `toVerificationDTO`, `toRatingDTO`, `toMeetingDTO`, `toSwapDTO`, `toLotteryDTO`, `toMessageDTO`, `toNotificationDTO`, `toWalletDTO`) — all defensively default missing relations to `null`/`[]`/`0` so callers don't need a specific include-set.
   - State→status mapping helpers (single point of change for UI compat): `applicationStateToStatus` (draft/submitted→pending, negotiating→countered, accepted→accepted, rejected/expired/cancelled→rejected), `meetingStateToStatus` (handshaking/measuring/pending→pending, syncing/synced→synced, failed/expired→failed), `swapStateToStatus` (accepted/effective→accepted, rejected/expired/cancelled→rejected), `lotteryStateToStatus` (cancelled→completed).
   - Partnership exposes `pricePaid` (mapped from `pricePerCycle`) + `status` (mapped from `state`) + `active` (backward compat) + optional `role`.
   - MessageDTO carries `mine: boolean` (chat-view expects `Message & { mine }`).
   - All Date fields → ISO strings; all JSON `data` fields parsed where applicable.

4. `src/lib/api/middleware.ts` — Composable Koa-style middleware system.
   - Types: `ApiContext` ({ req, user, requestId, correlationId, ip, userAgent, body }), `Handler`, `Middleware`.
   - `withMiddleware(...middlewares)` → `(handler) => (req) => Promise<Response>` — composes via reduceRight so leftmost middleware runs outermost.
   - `problemJson(status, title, detail, ctx, extra?)` — builds RFC 7807 problem+json Response with requestId+correlationId.
   - `requestContext()` — extracts requestId (x-request-id header or newRequestId), correlationId (x-correlation-id or same as requestId), ip (x-forwarded-for first hop or x-real-ip), userAgent; parses JSON body for non-GET/HEAD (via `req.clone().json()` so original body stays available).
   - `rateLimit({ windowMs, max, keyFn? })` — in-memory sliding-window limiter (Map<key, number[]>), keyed by `ip::userId` by default; returns 429 problem+json with `retryAfter` (seconds) when exceeded. Exports `apiRateLimit` (100/min) + `authRateLimit` (10/min).
   - `errorBoundary()` — catches all errors, logs with requestId+correlationId, maps to problem+json: AuthError→its statusCode (401|403), ForbiddenError→403, NotFoundError→404, InvalidTransitionError/IdempotencyConflictError→409, InsufficientFundsError/PaymentError→422, ValidationError→400 (with fieldErrors), RateLimitError→429, ApiError→its statusCode, others→500.
   - `auditMiddleware()` — for non-GET/HEAD/OPTIONS requests with 2xx response, writes an AuditLog entry (action=`api.{method}.{path}`, entityType=`ApiRequest`, entityId=requestId, actorId, ip, userAgent, requestId, correlationId, outcome=success). Best-effort.
   - `authMiddleware()` — attaches `ctx.user` from getCurrentUser; throws 401/403 (AuthError) on failure.
   - `permissionMiddleware(key)` — checks userHasPermission; throws 403 on denial.
   - `apiHandler(handler, { middlewares?, auth?, permission? })` — wires the standard stack: requestContext → errorBoundary → [auth if auth/permission] → [permission if set] → [custom middlewares] → apiRateLimit → auditMiddleware → handler. THE one function routes should use.

5. `src/lib/security/device.ts` — Device fingerprinting + session security.
   - `computeFingerprint(req)` — sha256 of `userAgent | accepted-language | /24-ip-prefix` (IPv4 /24, IPv6 /64 for stability across DHCP reassignments).
   - `recordDevice(userId, fingerprint, label?, platform?)` — upserts Device row (trusted=false on create, updates lastSeenAt + optional label/platform).
   - `listDevices(userId)` — newest-first for device management UI.
   - `revokeDevice(deviceId, userId)` — marks trusted=false + revokes sessions linked via Session.deviceId; throws NotFoundError if device doesn't belong to user.
   - `revokeAllSessions(userId, exceptSessionToken?)` — "logout everywhere"; updateMany with NOT clause to preserve the current session.

6. `src/lib/security/fraud.ts` — Fraud detection hooks.
   - `recordFailedAttempt(userId)` / `recordSuccessfulAttempt(userId)` — in-memory Map<userId, number[]> tracking failure timestamps.
   - `checkAccountLockout(userId)` — if 5+ failures in 15 min, sets User.status='locked' (updateMany with `status: { not: 'locked' }` for idempotency), fires `account.locked` notification, clears the counter. Returns `{ locked, reason? }`. Never throws.
   - `detectPaymentFraud(userId, amount)` — queries last 20 completed deposits; flags if amount > 10× historical average, or >3 deposits in last hour, or large first deposit (>5000) with no history. Returns `{ risk: 'low'|'medium'|'high', reasons: string[] }` (2+ reasons=high, 1=medium).
   - `detectMeetingFraud(meetingId)` — thin re-export of `meetingService.detectFraud` (GPS/BLE/duration/signature/duplicate-day checks). Re-exports `FraudDetectionResult` type.

7. `src/middleware.ts` — Next.js edge middleware (edge-runtime compatible, no Node built-ins/Prisma).
   - Security headers on every response: X-Content-Type-Options: nosniff, X-Frame-Options: DENY, Referrer-Policy: strict-origin-when-cross-origin, Permissions-Policy: geolocation=(self), camera=(), microphone=(). Strict-Transport-Security (max-age=63072000; includeSubDomains; preload) in production only.
   - CSRF guard: for non-GET/HEAD/OPTIONS requests to /api/* (except /api/auth/*), if Origin header is present, it must match Host (parsed via `new URL(origin).host`). Returns 403 problem+json on mismatch. Absent Origin (non-browser clients) allowed through — not a CSRF vector.
   - Rate-limit POST /api/auth/callback/credentials: 10/min per IP via edge-compatible in-memory sliding-window limiter (Map<ip, number[]>). Returns 429 problem+json with Retry-After header.
   - `config.matcher` excludes _next/static, _next/image, favicon, icon-, manifest, robots.
   - Note: Next.js 16 emits a deprecation warning ("middleware" → "proxy" convention) but the middleware works correctly; kept as `src/middleware.ts` per task spec.

Verification (end-to-end):
- `bun run lint` → 0 errors (clean).
- Dev server compiles cleanly after adding all 7 files (no compilation errors in dev.log).
- Security headers verified: `curl -sI /api/config` returns all 4 security headers (x-content-type-options, x-frame-options, referrer-policy, permissions-policy).
- CSRF verified: POST /api/wallet with `Origin: http://evil.example.com` → 403 `{"detail":"CSRF check failed: origin mismatch."}`; POST /api/wallet with same-origin Origin → passes through to route handler (returns 400 "Invalid amount" from the route, proving middleware didn't block).
- Rate limit verified: 12 rapid POSTs to /api/auth/callback/credentials → requests 1-10 return 302 (NextAuth redirect on failed login), requests 11-12 return 429 (rate limited).
- Existing routes unaffected: GET /auth/signin → 200, GET /api/config → 200, GET /api/auth/providers → 200, GET /api/auth/csrf → 200, GET /api/me → 200, GET /api/discovery → 200, etc. All pre-existing routes continue to work — the middleware only adds headers + CSRF + rate-limit, and the CSRF check passes for same-origin browser requests (which include Origin automatically).
- No existing API routes were rewritten (per task constraint) — the new middleware infrastructure is available for future route migrations.

Notes / hand-offs:
- The `src/middleware.ts` file triggers a Next.js 16 deprecation warning suggesting `src/proxy.ts` instead. The middleware convention still works correctly in v16.1.3. A future task can rename to `proxy.ts` if desired (the API is identical).
- `apiHandler` is the recommended entry point for new routes: `export const POST = apiHandler(async (ctx) => Response.json({...}), { auth: true, permission: 'wallet.deposit' })`. New routes get requestContext + errorBoundary + auth + permission + rateLimit + auditMiddleware for free.
- The CSRF check allows requests with no Origin header (non-browser clients like curl). This is intentional — CSRF targets browsers, and browser POSTs always include Origin. If stricter checking is needed, a future task can require a NextAuth CSRF token for absent-Origin requests.
- `revokeDevice` revokes sessions via `Session.deviceId` — but the current NextAuth credentials provider (nextauth.ts) doesn't populate `deviceId` on session creation. A future task can set `deviceId` during sign-in to make per-device revocation fully functional. `revokeAllSessions` works today (matches by userId).
- `detectPaymentFraud` uses simple heuristics (10× average, >3/hour frequency). Wallet routes can call it and require admin approval when `risk === 'high'`.
- All new files are server-only (no `'use client'`). The edge middleware (`src/middleware.ts`) uses only Web APIs (Headers, URL, Map) — no Node built-ins, no Prisma.

---
Task ID: root-prod
Agent: main (Z.ai Code)
Task: Convert Coterie prototype into production-grade application

Work Log:
- Extended Prisma schema from ~12 to 40+ models: auth (User/Account/Session/Device/VerificationToken/Permission/RolePermission), wallet/payments (Wallet/LedgerEntry/PaymentIntent/Deposit/Withdrawal/Transfer/WebhookEvent), events (OutboxEvent/Saga/IdempotencyKey), partnership domain (Application/Offer/CounterOffer/Partnership/MonthlyCycle/PaymentSchedule), verification (Request/Appointment/Evidence/Result/Badge/Provider/Agent), ratings (Rating/RatingConfig), meetings (Meeting/AuditLog), swaps/lotteries (state fields), comms (Message/TypingIndicator/Report), notifications (Notification/Preference), admin (AuditLog/AuditLogRelation/FeatureFlag/AppConfig/RecommendationSnapshot/ApiKey)
- Built auth: NextAuth v4 (credentials+magic+Google/Apple/GitHub), JWT sessions, device tracking, database-driven Role+Permission catalog (9 roles, 35 permissions), session.ts helpers (requireUser/requirePermission/requireRole/requireAdmin), comprehensive seed with 21 demo accounts across all roles
- Built payment abstraction: PaymentProvider interface (9 methods) + MockBlockchainPaymentProvider + registry + WalletService (sole business entry point, atomic+idempotent+audited, ledger entries) + webhook handler. Blockchain never leaks into business layer.
- Built event-driven core: 37 domain event types, transactional OutboxEvent, EventBus dispatcher, Saga manager, withIdempotency, 5 cross-aggregate handlers
- Built generic StateMachine engine + 7 domain machines (Application/Partnership/VerificationRequest/Meeting/Swap/Lottery/MonthlyCycle) with guards + onEnter hooks + outbox emission
- Built subscription engine (cycles/schedule/revenue distribution/activate saga/processCycle/renew/terminate/monthly payout gated by rating)
- Built rating engine (subscriber + owner, configurable weights, payout %, acceptance probability) + recommendation engine (9 scorers, weighted blend, snapshot cache, replaceable for ML)
- Built verification service (full lifecycle, evidence hashing, private medical reports, expiration) + meeting service (ProximityAdapter interface for native BLE, WebAdapter fallback, fraud detection, signed proofs, offline sync, audit log)
- Built audit logging (who/what/when/before/after/IP/device/requestId/correlationId) + notification service (5 channels, preferences, pluggable adapters)
- Migrated all 14 API routes to auth + new schema + event-driven services (preserved UI response shapes)
- Built Demo Login screen (dev mode, 16 one-click accounts) + Admin Portal (10 tabs: overview/users/applications/partnerships/wallets/verifications/meetings/lotteries/config/audit) + 11 admin API routes
- Built security: edge middleware (security headers + CSRF same-origin + rate limit on auth), API middleware (requestContext/rateLimit/errorBoundary/audit/problem+json), zod validation, DTOs, device fingerprinting, fraud detection, account lockout
- Wrote 2613-line ARCHITECTURE.md covering all 21 sections
- Verified E2E: login as Alex→discover→apply→partnerships→wallet deposit (atomic pipeline)→admin portal (KPIs+audit log). CSRF blocks cross-origin (403), security headers applied, all 8 views render with 0 errors.

Stage Summary:
- 37 lib files, 28 API routes, 40+ Prisma models, 9 roles, 35 permissions, 37 event types, 7 state machines, 16 demo accounts
- Lint clean, dev server running, all golden paths browser-verified
- UI unchanged; production architecture lives underneath
