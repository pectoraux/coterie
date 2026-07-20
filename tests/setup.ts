/**
 * Vitest per-file setup — runs once per test file (pool: 'forks' isolates
 * each file in its own subprocess; setupFiles runs at the top of each).
 *
 * Env vars are set in `tests/set-env.ts` (listed FIRST in setupFiles) so
 * they're available before this file imports `@/lib/db`.
 *
 * Responsibilities:
 *   1. Import the Prisma client and `$connect()` it.
 *   2. Before each test FILE: delete all data + reseed minimal test data
 *      (`beforeAll`).
 *   3. After all tests in the file: `db.$disconnect()`.
 *   4. Re-export `testDb` + `seedTestData` for convenience.
 */

import { db } from '@/lib/db'
import { cleanDb, seedTestData } from './helpers/seed'

// ─────────────────────────────────────────────────────────────────────────────
// Connect.
// ─────────────────────────────────────────────────────────────────────────────
await db.$connect()

// ─────────────────────────────────────────────────────────────────────────────
// Per-file setup — clean + reseed before the first test runs.
// ─────────────────────────────────────────────────────────────────────────────
beforeAll(async () => {
  await cleanDb()
  await seedTestData()
}, 30000)

// ─────────────────────────────────────────────────────────────────────────────
// Per-file teardown — disconnect.
// ─────────────────────────────────────────────────────────────────────────────
afterAll(async () => {
  await db.$disconnect()
})

// ─────────────────────────────────────────────────────────────────────────────
// Convenience exports.
// ─────────────────────────────────────────────────────────────────────────────
export const testDb = db
export { cleanDb, seedTestData } from './helpers/seed'
export { loginAs, TEST_USER_PASSWORD } from './helpers/seed'
export type { SeedResult } from './helpers/seed'
