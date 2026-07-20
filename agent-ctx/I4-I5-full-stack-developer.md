---
Task ID: I4-I5
Agent: full-stack-developer
Task: Queue system enhancement (retries/backoff/DLQ/priority/idempotency/progress/cancellation/scheduling + 3 new workers) and Search infrastructure (provider abstraction + 3 providers + service + API + discovery wiring).

Work Log:
- Read existing queue infrastructure first: `src/lib/workers/queue.ts`, `providers/{memory,redis,sqs}-queue.ts`, `factory.ts`, `registry.ts`, `runner.ts`, and all 7 existing job modules. Also read `src/lib/audit.ts`, `src/lib/runtime/worker.ts`, `src/lib/runtime/shutdown.ts`, `src/lib/domain-engine/recommendation-engine.ts`, `src/app/api/discovery/route.ts`, `src/app/api/admin/overview/route.ts`, the full Prisma schema (1170 lines), `.env.example`, and the test setup. Confirmed no tests reference the queue, so the Job interface could be reshaped safely.
- Enhanced `src/lib/workers/queue.ts` (Part 1a):
  * Added `BackoffStrategy = 'fixed' | 'exponential'` type and `computeBackoff()` / `clampProgress()` helpers.
  * Extended the `Job` interface with `priority` (default 5, 0=highest), `backoffStrategy`, `backoffMs`, `progress` (0..100), `cancelled`, `scheduledAt`, `deadLettered`, `deadLetterReason`, `deadLetteredAt`. Kept existing `attempts`, `maxAttempts`, `enqueuedAt`, `availableAt`, `idempotencyKey`, `lastError`.
  * Extended `EnqueueOptions` with `priority`, `backoffStrategy`, `backoffMs`, `scheduledAt` (alongside existing `delay`, `idempotencyKey`, `maxAttempts`).
  * Added 6 new methods to `JobQueue`: `getJob`, `cancelJob`, `getProgress`, `updateProgress`, `getDeadLetterQueue(opts?)`, `requeueFromDLQ(jobId)`, `getQueueStats()`.
  * Exported `DEFAULT_JOB_PRIORITY=5`, `DEFAULT_JOB_MAX_ATTEMPTS=3`, `DEFAULT_JOB_BACKOFF_MS=2000`, `DEFAULT_JOB_BACKOFF_STRATEGY='exponential'`.
- Enhanced `src/lib/workers/providers/memory-queue.ts` (Part 1b):
  * Added a separate `dlq: Map` for dead-lettered jobs (retained for inspection / requeue).
  * `enqueue` now reads `priority` / `backoffStrategy` / `backoffMs` / `scheduledAt` from options and stamps them on the new `InternalJob`.
  * `dequeue` now picks the highest-priority visible job (priority asc → availableAt asc → enqueuedAt asc) and skips cancelled + scheduled-future jobs (the latter are also auto-dropped on dequeue).
  * `nack` now uses `computeBackoff()` to honour the per-job `backoffStrategy` + `backoffMs`; dead-letters after `maxAttempts` by moving the job to `dlq` + writing an `AuditLog('worker.dead_letter')` row.
  * Implemented `getJob`, `cancelJob` (writes `worker.job.cancelled` audit), `getProgress`, `updateProgress` (uses `clampProgress`), `getDeadLetterQueue` (cursor-paginated, newest first), `requeueFromDLQ` (resets attempts + backoff + progress + cancelled + deadLetter flags, re-inserts into active map, writes `worker.dlq.requeued` audit), `getQueueStats` (counts pending/active/delayed/failed/deadLettered).
  * Added `toPublicJob()` helper that returns only public Job fields (drops the internal `inflight` flag).
- Enhanced `src/lib/workers/providers/redis-queue.ts` (Part 1c):
  * `enqueue` now passes `priority`, `attempts`, `backoff: { type, delay }`, `removeOnComplete: 1000`, `removeOnFail: 5000` to BullMQ. `scheduledAt` is converted to a `delay` in ms; `idempotencyKey` is passed as `jobId` for BullMQ dedup.
  * Added `toJob(bull)` mapper that converts BullMQ's `Job` to our `Job` shape (computes `deadLettered` from `attemptsMade >= opts.attempts && failedReason`).
  * Implemented `getJob` (BullMQ `queue.getJob`), `cancelJob` (marks `cancelled` in data, then `job.remove()`), `getProgress`/`updateProgress` (BullMQ native progress API), `getDeadLetterQueue` (uses `queue.getFailed(start, end)` with index-based cursor), `requeueFromDLQ` (BullMQ `job.retry()`), `getQueueStats` (uses `queue.getJobCounts`).
- Enhanced `src/lib/workers/providers/sqs-queue.ts` (Part 1d):
  * Documented the SQS limitations (no progress reporting, no real cancellation, no priority, DelaySeconds capped at 900s, DLQ must be configured via RedrivePolicy).
  * `enqueue` now serializes priority/backoffStrategy/backoffMs/scheduledAt into the message body + sends priority as a Number message attribute.
  * Implemented `getJob` (returns inflight copy), `cancelJob` (best-effort DeleteMessage on inflight), `getProgress` (no-op → 0), `updateProgress` (no-op), `getDeadLetterQueue` (peeks `SQS_DLQ_URL` if configured), `requeueFromDLQ` (throws — SQS doesn't support requeue-by-id), `getQueueStats` (returns inflight count, rest 0).
- Updated `src/lib/workers/registry.ts` (Part 1e):
  * Extended `JobMeta` with `priority`, `scheduledAt`, and a `progress(pct: number) => Promise<void>` callback. The runner injects a best-effort callback that delegates to `queue.updateProgress`.
  * Added the 3 new worker modules to `JOB_MODULES`.
- Enhanced `src/lib/workers/runner.ts` (Part 1e):
  * `loadHandlers()` now imports the 10 worker modules (7 original + cleanup + analytics + meeting).
  * `dispatch()` now (1) double-checks `job.cancelled` (acks + writes `worker.job.skipped.cancelled` audit), (2) skips jobs whose `scheduledAt` is in the future (nacks so visibility is pushed back), (3) injects the `progress(pct)` callback into `JobMeta`, (4) touches a per-worker `WorkerHeartbeat` (name, running, lastRun, lastError, runs, failures).
  * Added 3 new cron schedules: `cleanup-daily` (24h, priority 8), `analytics-hourly` (1h, priority 7), `meeting-lifecycle` (15min, priority 6 — enqueues both `meeting.expire` + `meeting.sync`).
  * Added admin surface: `getStats()` (queue stats + heartbeats + job types + cron list), `getDLQ(limit, cursor)`, `requeueFromDLQ(jobId)`, `cancelJob(jobId)`.
- Created `src/lib/workers/jobs/cleanup-worker.ts` (Part 1f):
  * `cleanup.run` job — 5 cleanup targets: revoked sessions older than 30d, expired verification tokens, verified meetings past `expiresAt` (flips to `expired`), audit logs older than 365d (configurable via `CLEANUP_AUDIT_RETENTION_DAYS`), orphaned outbox events (`state='dispatched'` older than 7d, configurable via `CLEANUP_OUTBOX_RETENTION_DAYS`).
  * Each target is wrapped in try/catch (one failure doesn't abort the batch), batched at 500 rows per pass, and writes a `cleanup.run` audit summary + per-target `cleanup.run.target_failed` audit on errors.
  * Supports a `target` payload for admin-triggered spot cleans.
- Created `src/lib/workers/jobs/analytics-worker.ts` (Part 1f):
  * `analytics.daily` job — computes 13 metrics for the current UTC day: registrations, applications, acceptedApplications, acceptanceRate, activePartnerships, revenue + revenueTransactions, deposits (count + amount), withdrawals (count + amount), paymentFailures, meetingCompletions, lotteryParticipation (tickets + totalQuantity).
  * Upserts an `AnalyticsSnapshot` row keyed by `date` (UTC midnight) — re-running the worker for the same day refines the snapshot as the day progresses.
  * Writes an `analytics.daily.computed` audit row with the full metrics payload.
- Created `src/lib/workers/jobs/meeting-worker.ts` (Part 1f):
  * `meeting.expire` job — finds meetings in `pending`/`handshaking`/`measuring`/`verified`/`syncing` whose `expiresAt` has passed and flips them to `expired` with `failureReason='proof TTL exceeded'`, plus a `MeetingAuditLog` row per meeting.
  * `meeting.sync` job — finds meetings in `syncing` state, advances them to `synced` once `syncedAt` is set (the native bridge uploads the proof bundle). Auto-marks `syncedAt` for meetings stuck in `syncing` for more than 60s (simulates offline upload on reconnect — a no-op if `syncedAt` is explicitly set elsewhere).
  * Both jobs batch at 200 meetings and write `meeting.expire.batch` / `meeting.sync.batch` audit summaries.
- Added `AnalyticsSnapshot` model to both `prisma/schema.prisma` and `prisma/schema.postgres.prisma` (Part 1g) — `id`, `date` (unique, UTC midnight), `metrics` (JSON string), `computedAt`. Ran `bun run db:push` successfully.
- Created `src/app/api/admin/queue/route.ts` (Part 1h):
  * GET → requires `admin.audit.view`; returns `{ stats, workers, jobTypes, crons, provider, dlq: { jobs, nextCursor } }` via `workerRunner.getStats()` + `workerRunner.getDLQ()`.
  * POST → requires `admin.finance.manage`; requeues a DLQ job by `jobId` via `workerRunner.requeueFromDLQ()`; writes `admin.queue.requeue` audit.
  * DELETE → requires `admin.finance.manage`; cancels a queued job by `jobId` via `workerRunner.cancelJob()`; writes `admin.queue.cancel` audit.
- Created `src/lib/search/provider.ts` (Part 2a) — `SearchProvider` interface + `SearchDocument`, `SearchQuery`, `SearchResult`, `SearchHit`, `IndexConfig` types. `SearchQuery` supports `index`, `query`, `filters`, `facets`, `page`, `limit`, `sort`, `geo` (lat/lng/radiusKm), `highlight`, `typoTolerance`.
- Created `src/lib/search/providers/memory-search.ts` (Part 2a) — in-process full-text search with substring + token matching, Levenshtein typo tolerance (≤2 for short queries), filter (exact match for scalars, OR for arrays), single-attribute sort, 1-based pagination, basic faceting, Haversine geo filtering, `<em>`-wrapped highlighting. Per-index `IndexConfig` (searchableAttributes, filterableAttributes, sortableAttributes, geoField).
- Created `src/lib/search/providers/meilisearch.ts` (Part 2a) — uses the `meilisearch` npm package (installed via `bun add meilisearch`). Maps our `SearchQuery` to Meili's API: `q`, `filter` (built as `attr = "value" AND …`; arrays become `(a OR b)`; geo becomes `_geoRadius(lat,lng,radiusM)`), `facets`, `page`/`hitsPerPage`, `sort` (`["field:order"]`), `attributesToHighlight`, `typoTolerance: { enabled: true }`. `createIndex` calls `client.createIndex()` + `updateSearchableAttributes` / `updateFilterableAttributes` / `updateSortableAttributes`. Falls back gracefully when env is missing (the factory picks memory).
- Created `src/lib/search/providers/typesense.ts` (Part 2a) — full stub that throws "not configured" if `TYPESENSE_URL` / `TYPESENSE_API_KEY` are unset. Documented the full Typesense API mapping in the file header (collection documents search, filter_by syntax, facet_by, sort_by, geo filter, highlight_full_fields, num_typos).
- Created `src/lib/search/registry.ts` (Part 2a) — `getSearchProvider()` (sync, returns memory if not yet resolved + triggers async resolution in background), `getSearchProviderAsync()` (async, dynamically imports the configured provider), `getSearchProviderName()`, `listSearchProviders()`, `resetSearchProviderCache()`. Reads `SEARCH_PROVIDER` env (`memory | meilisearch | typesense | elasticsearch`); falls back to memory if required env is missing.
- Created `src/lib/search/service.ts` (Part 2b) — `SearchService` facade with `ensureIndices()`, `indexProfiles()` / `indexProfile(id)` / `removeProfile(id)`, `searchProfiles(query, opts?)` (supports city/minRating/maxMonthlyPrice/sort/geo/page/limit), `indexUsers()` / `searchUsers(query)`, `indexLotteries()` / `searchLotteries(query)`, `reindexAll()`, `getSearchStats()`. Defines 3 indices (`profiles`, `users`, `lotteries`) with their `IndexConfig`s. Range filters (minRating, maxMonthlyPrice) are post-filtered client-side for the memory provider — production callers using Meilisearch would express these as `filter_by` expressions natively.
- Created `src/lib/search/index.ts` barrel.
- Created `src/app/api/search/route.ts` (Part 2c) — GET endpoint with `q`, `index`, `city`, `minRating`, `maxPrice`, `state`, `role`, `userStatus`, `sort`, `lat`/`lng`/`radiusKm`, `page`, `limit` query params. The `users` index requires ADMIN/SUPER_ADMIN/SUPPORT/FINANCE role (it exposes emails). Also added a POST endpoint with `action: 'reindex' | 'ensure'` for admin maintenance.
- Updated `src/app/api/discovery/route.ts` (Part 2d) — added a new search-service branch at the top of GET: when `SEARCH_PROVIDER !== 'memory'` AND the user passed a `q` query, delegates the text search to `searchService.searchProfiles()` (with sort=distance for `nearby`, sort=rating for `verified`/`ai`, geo radius 50km for `nearby`). Maps hits back to the `Profile` DTO and returns `{ profiles, searchMeta: { provider, total, processingTimeMs } }`. Falls back to the recommendation engine on 0 hits or any error. Backward-compatible — the memory provider path is unchanged.
- Updated `.env.example` (Part 2e) — added `SQS_DLQ_URL`, a new `# ─── Search ───` section with `SEARCH_PROVIDER`, `MEILISEARCH_URL`, `MEILISEARCH_API_KEY`, `TYPESENSE_URL`, `TYPESENSE_API_KEY`.
- Removed 2 stale `// eslint-disable-next-line no-console` directives in `src/instrumentation.ts` that were flagged as unused (pre-existing — left by an earlier agent).
- Verified: `bun run db:push` → schema in sync; `bun run lint` → 0 errors, 0 warnings; `npx vitest run` → 81/81 tests pass; dev server boots cleanly; `GET /api/health` → 200; `GET /api/search?q=test` → 401 (auth required, as designed); `GET /api/admin/queue` → 401 (auth required, as designed).

Files Created:
- `src/lib/workers/jobs/cleanup-worker.ts`
- `src/lib/workers/jobs/analytics-worker.ts`
- `src/lib/workers/jobs/meeting-worker.ts`
- `src/app/api/admin/queue/route.ts`
- `src/lib/search/provider.ts`
- `src/lib/search/providers/memory-search.ts`
- `src/lib/search/providers/meilisearch.ts`
- `src/lib/search/providers/typesense.ts`
- `src/lib/search/registry.ts`
- `src/lib/search/service.ts`
- `src/lib/search/index.ts`
- `src/app/api/search/route.ts`

Files Modified:
- `src/lib/workers/queue.ts` (Job + JobQueue interface extensions)
- `src/lib/workers/providers/memory-queue.ts` (priority/backoff/DLQ/progress/cancel/scheduling/stats)
- `src/lib/workers/providers/redis-queue.ts` (BullMQ priority/attempts/backoff/progress + DLQ via getFailed)
- `src/lib/workers/providers/sqs-queue.ts` (full interface impl with documented limitations)
- `src/lib/workers/registry.ts` (JobMeta.progress callback + 3 new job modules)
- `src/lib/workers/runner.ts` (priority-aware dispatch, cancellation, scheduling, progress callback, 3 new crons, admin surface)
- `src/app/api/discovery/route.ts` (search-service branch when SEARCH_PROVIDER != memory)
- `prisma/schema.prisma` + `prisma/schema.postgres.prisma` (AnalyticsSnapshot model)
- `.env.example` (SQS_DLQ_URL + Search section)
- `src/instrumentation.ts` (removed 2 stale eslint-disable directives)
- `package.json` + `bun.lock` (added `meilisearch` dependency)

Notes for Next Agent:
- The `worker.dead_letter` audit action is written by the memory queue's `nack()` directly (not by the runner). The runner writes `worker.no_handler`, `worker.job.skipped.cancelled`, `worker.job.cancelled`, `worker.dlq.requeued`, `admin.queue.requeue`, `admin.queue.cancel`. New cron actions: `cleanup.run`, `analytics.daily.computed`, `meeting.expire.batch`, `meeting.sync.batch`.
- The search-service branch in `/api/discovery` is OFF by default (memory provider) so the recommendation engine remains the source of truth for text search. Setting `SEARCH_PROVIDER=meilisearch` (or `typesense` once implemented) flips discovery to use the search service when `q` is present, with a fallback to the recommendation engine on 0 hits or any error.
- The Typesense provider is a stub — its file header documents the full API mapping so a future agent can implement it without re-deriving the contract.
- The SQS provider's `requeueFromDLQ` throws (SQS doesn't support requeue-by-id) — admins must use the AWS console / start-message-move-task API for SQS DLQ redrive.
- The `AnalyticsSnapshot` model is in both `schema.prisma` (SQLite) and `schema.postgres.prisma` (Postgres) — kept in sync.
