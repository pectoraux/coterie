/**
 * OTP + magic-link storage — short-lived, one-time-use secrets.
 *
 * All operations go through the cache abstraction (`getCacheAsync()`),
 * which means they use Redis in prod and memory in dev — transparently.
 *
 * Key conventions (Redis keys, all prefixed with `coterie:otp:`):
 *   `coterie:otp:code:{key}`     — stores an OTP code, TTL `ttlSec`.
 *   `coterie:otp:magiclink:{token}` — stores an email, TTL `ttlSec`.
 *
 * OTPs are one-time-use: `verifyOtp` deletes the key on success.
 * Magic links are one-time-use: `consumeMagicLink` deletes the key on
 * success.
 *
 * Server-only.
 */

import { getCacheAsync, type Cache } from './cache'

const K = {
  otp: (key: string) => `coterie:otp:code:${key}`,
  magicLink: (token: string) => `coterie:otp:magiclink:${token}`,
} as const

let cachedCache: Cache | null = null

async function cache(): Promise<Cache> {
  if (cachedCache) return cachedCache
  cachedCache = await getCacheAsync()
  return cachedCache
}

/** Test-only escape hatch. */
export function resetOtpCache(): void {
  cachedCache = null
}

// ─────────────────────────────────────────────────────────────────────────────
// OTP codes
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Store an OTP `code` for `key` (typically the user's email or phone).
 * Expires after `ttlSec` (default 5 minutes).
 */
export async function storeOtp(
  key: string,
  code: string,
  ttlSec: number,
): Promise<void> {
  const c = await cache()
  await c.set(K.otp(key), { code, attempts: 0 }, ttlSec)
}

/**
 * Verify the OTP for `key`. Returns `true` if the code matches, `false`
 * otherwise. One-time-use: the stored OTP is deleted on a successful
 * match (and on too many failed attempts — see `maxAttempts`).
 *
 * To prevent brute-force, the caller should rate-limit verify attempts
 * via the rate-limiter before calling this function.
 */
export async function verifyOtp(
  key: string,
  code: string,
  opts: { maxAttempts?: number } = {},
): Promise<boolean> {
  const maxAttempts = opts.maxAttempts ?? 5
  const c = await cache()
  const stored = await c.get<{ code: string; attempts: number }>(K.otp(key))
  if (!stored) return false

  if (stored.attempts >= maxAttempts) {
    // Too many attempts — invalidate.
    await c.del(K.otp(key))
    return false
  }

  if (stored.code !== code) {
    // Increment attempts and rewrite (best-effort TTL preservation).
    const next = { code: stored.code, attempts: stored.attempts + 1 }
    await c.set(K.otp(key), next, 300)
    return false
  }

  // Success — one-time-use.
  await c.del(K.otp(key))
  return true
}

/**
 * Peek at the stored OTP without consuming it (admin / debug only).
 * Returns the code as a string, or `null` if not present.
 */
export async function peekOtp(key: string): Promise<string | null> {
  const c = await cache()
  const stored = await c.get<{ code: string; attempts: number }>(K.otp(key))
  return stored?.code ?? null
}

/** Manually invalidate an OTP (e.g. when a new one is issued). */
export async function invalidateOtp(key: string): Promise<void> {
  const c = await cache()
  await c.del(K.otp(key))
}

// ─────────────────────────────────────────────────────────────────────────────
// Magic links
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Store a magic-link `token` → `email` mapping. Expires after `ttlSec`
 * (default 15 minutes).
 */
export async function storeMagicLink(
  token: string,
  email: string,
  ttlSec: number,
): Promise<void> {
  const c = await cache()
  await c.set(K.magicLink(token), { email }, ttlSec)
}

/**
 * Consume a magic-link `token`. Returns the associated email if the
 * token was valid + not yet consumed, otherwise `null`. One-time-use:
 * the token is deleted on success.
 */
export async function consumeMagicLink(token: string): Promise<string | null> {
  const c = await cache()
  const stored = await c.get<{ email: string }>(K.magicLink(token))
  if (!stored) return null
  await c.del(K.magicLink(token))
  return stored.email
}

/**
 * Peek at the magic-link email without consuming it (debug / admin only).
 */
export async function peekMagicLink(token: string): Promise<string | null> {
  const c = await cache()
  const stored = await c.get<{ email: string }>(K.magicLink(token))
  return stored?.email ?? null
}
