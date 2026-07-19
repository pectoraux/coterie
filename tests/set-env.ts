/**
 * Test environment bootstrap — MUST be the first setupFile.
 *
 * Sets `DATABASE_URL=file:./db/test.db` (and other test-only env vars)
 * BEFORE any module that transitively imports `@/lib/db` is loaded.
 *
 * Why a separate file? ES module imports are hoisted to the top of each
 * module. If we set `process.env.DATABASE_URL` inside `tests/setup.ts`
 * but ALSO `import { db } from '@/lib/db'` there, the import (and the
 * PrismaClient construction it triggers) runs BEFORE the env assignment.
 * The PrismaClient would then bind to whatever DATABASE_URL was set by
 * `.env` (the dev database!) and every test would pollute dev data.
 *
 * By keeping this file FREE of any `@/lib/*` imports, vitest evaluates
 * it first (it's listed before `setup.ts` in `setupFiles`), the env vars
 * are set, and only THEN does `setup.ts` import `@/lib/db` — which
 * constructs the PrismaClient against the test database.
 *
 * Server-only. No imports of `@/lib/*`.
 */

process.env.DATABASE_URL = 'file:./db/test.db'
process.env.NEXTAUTH_SECRET = 'test-secret-1234567890abcdef1234567890abcdef'
process.env.NEXTAUTH_URL = 'http://localhost:3000'
process.env.DEMO_ENVIRONMENT = 'true'

// Meeting-proof thresholds — the schema default is 1m / 180s, but the
// meeting-service reads env vars with code defaults of 5m / 60s. Force
// the spec values so the "distance > 1m → failed" and "duration < 180s →
// failed" assertions behave as documented.
process.env.MEETING_MIN_DISTANCE_M = '1'
process.env.MEETING_MIN_DURATION_SEC = '180'
process.env.MEETING_PROOF_TTL_HOURS = '24'
process.env.MEETING_PROOF_SECRET = 'test-meeting-proof-secret'

// No PaySwap env vars → mock provider is used automatically.
