/**
 * Vitest global setup — runs ONCE before any test file.
 *
 * Ensures the test SQLite database (`db/test.db`) exists with the Prisma
 * schema pushed. We delete any pre-existing test.db first so each test run
 * starts from a clean slate (no leftover tables / data from a prior schema).
 */

import { execSync } from 'child_process'
import fs from 'fs'
import path from 'path'

const PROJECT_ROOT = path.resolve(__dirname, '..')
const TEST_DB_PATH = path.join(PROJECT_ROOT, 'db', 'test.db')
const TEST_DB_URL = 'file:./db/test.db'

export default function setup(): void | (() => Promise<void> | void) {
  // Always delete + re-push so the schema is in sync (cheap on SQLite).
  if (fs.existsSync(TEST_DB_PATH)) {
    try {
      fs.unlinkSync(TEST_DB_PATH)
      // Remove SQLite WAL/SHM sidecars if present.
      for (const ext of ['-wal', '-shm', '-journal']) {
        const sidecar = `${TEST_DB_PATH}${ext}`
        if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar)
      }
    } catch {
      /* ignore — best effort */
    }
  }

  // Push the schema to the (now empty) test DB.
  // We use the project's prisma/schema.prisma (SQLite) — the DATABASE_URL
  // passed via env overrides the .env default.
  execSync('bunx prisma db push --skip-generate --accept-data-loss', {
    cwd: PROJECT_ROOT,
    stdio: ['ignore', 'ignore', 'pipe'],
    env: {
      ...process.env,
      DATABASE_URL: TEST_DB_URL,
    },
  })
}
