/**
 * Demo environment flag.
 *
 * Defaults to `true` so dev environments (where the seed creates demo
 * accounts) just work. Production MUST set `DEMO_ENVIRONMENT=false` to
 * hide the demo-login card on the sign-in page and reject credentials
 * provider sign-ins whose email is in the {@link DEMO_ACCOUNTS} list.
 *
 * Server-only (this module reads `process.env` at import time).
 */

/**
 * `true` unless `DEMO_ENVIRONMENT=false` is set. Reads at module-eval
 * time so callers can `import { isDemoEnvironment } from '@/lib/config/demo'`
 * without paying for an env lookup per call.
 */
export const DEMO_ENVIRONMENT: boolean = process.env.DEMO_ENVIRONMENT !== 'false'

/**
 * Returns the current demo-environment status. Use this (instead of the
 * static export) if you expect the env var to change at runtime (rare).
 */
export function isDemoEnvironment(): boolean {
  return process.env.DEMO_ENVIRONMENT !== 'false'
}
