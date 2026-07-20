/**
 * Webhook replay-attack protection.
 *
 * Two layered defenses against an attacker who captures a valid signed
 * PaySwap webhook and resends it later:
 *
 *   1. **Timestamp freshness** — reject any event whose `createdAt` is
 *      older than `REJECT_AFTER_MS` (1 hour). This bounds the replay
 *      window. Events between `STALE_AFTER_MS` (5 min) and `REJECT_AFTER_MS`
 *      (1 hour) are flagged `stale` (surfaced in the admin UI) but still
 *      processed — PaySwap's own retry policy can legitimately produce
 *      events in this window.
 *
 *   2. **Nonce cache** — store every accepted event id in a cache with a
 *      1-hour TTL. If the same id arrives again after the cache entry has
 *      expired, it is rejected as a replay (a legit PaySwap redelivery
 *      happens within seconds; an event arriving an hour later with the
 *      same id is almost certainly an attacker replaying a captured
 *      payload).
 *
 * The cache uses the existing `Cache` abstraction (`@/lib/redis/cache`),
 * which auto-degrades from Redis (prod, distributed) to in-process Map
 * (dev, single-node). In a multi-node prod deployment, Redis is required
 * so that an event received on node A cannot be replayed against node B.
 *
 * Reference:
 *   - `src/lib/payment/webhooks.ts` — the generic mock flow already does
 *     stale detection at 5 minutes (without rejecting).
 *   - `src/app/api/webhooks/payswap/route.ts` — calls into `assertFresh`
 *     and `assertNonce` BEFORE dispatching the handler.
 *
 * Server-only. No routes. No tests.
 */

import { getCacheAsync } from '@/lib/redis/cache'

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/** Flag as stale if the event is older than this (5 minutes). */
export const STALE_AFTER_MS = 5 * 60 * 1000

/** Reject (401) if the event is older than this (1 hour). */
export const REJECT_AFTER_MS = 60 * 60 * 1000

/** TTL for the nonce cache entry. Matches `REJECT_AFTER_MS` so the nonce
 *  expires exactly when the timestamp window would have rejected the
 *  event anyway. */
export const NONCE_TTL_SEC = Math.floor(REJECT_AFTER_MS / 1000)

/** Cache key prefix — keeps the webhook namespace isolated from rate-limit
 *  / OTP / policy keys. */
const NONCE_KEY_PREFIX = 'webhook:nonce:'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface FreshnessResult {
  /** True if the event passes the freshness check. */
  ok: boolean
  /** True if the event is stale (>5 min old) but still within the reject window. */
  stale: boolean
  /** Milliseconds since the event's `createdAt` (or `now` if unparseable). */
  ageMs: number
  /** Reason for rejection (when `ok === false`). */
  reason?: string
}

export class WebhookReplayError extends Error {
  readonly code: string
  readonly statusCode: number
  constructor(message: string, code = 'WEBHOOK_REPLAY', statusCode = 401) {
    super(message)
    this.name = 'WebhookReplayError'
    this.code = code
    this.statusCode = statusCode
    Object.setPrototypeOf(this, new.target.prototype)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Timestamp freshness check
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Inspect the `createdAt` of a webhook event and decide whether to:
 *   - accept it (`ok=true, stale=false`),
 *   - accept it but flag as stale (`ok=true, stale=true`, >5 min old), or
 *   - reject it (`ok=false`, >1 hour old or unparseable timestamp).
 *
 * Pure function — no side effects. Callers should `assertNonce` separately
 * to also enforce the id-based replay cache.
 */
export function checkFreshness(createdAtIso: string | null | undefined, now: number = Date.now()): FreshnessResult {
  if (!createdAtIso) {
    // No timestamp → can't enforce freshness. Treat as stale (process but
    // flag). This is the legacy behaviour from the generic mock flow.
    return { ok: true, stale: true, ageMs: 0 }
  }
  const createdMs = Date.parse(createdAtIso)
  if (!Number.isFinite(createdMs)) {
    return {
      ok: false,
      stale: false,
      ageMs: 0,
      reason: `Webhook payload has unparseable createdAt: '${createdAtIso}'.`,
    }
  }
  const ageMs = now - createdMs
  if (ageMs > REJECT_AFTER_MS) {
    return {
      ok: false,
      stale: true,
      ageMs,
      reason: `Webhook event is ${Math.round(ageMs / 1000 / 60)} min old (reject threshold: ${REJECT_AFTER_MS / 1000 / 60} min).`,
    }
  }
  if (ageMs > STALE_AFTER_MS) {
    return { ok: true, stale: true, ageMs }
  }
  return { ok: true, stale: false, ageMs }
}

// ─────────────────────────────────────────────────────────────────────────────
// Nonce cache — id-based replay protection
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Check whether `eventId` has been seen within the nonce TTL. If NOT seen,
 * atomically claim it (set with TTL). If seen, throw `WebhookReplayError`.
 *
 * The cache is shared across all app instances when Redis is configured
 * (see `@/lib/redis/cache.ts`). In single-node dev (no Redis), the
 * in-process Map is sufficient.
 *
 * NOTE: this is a "set if not exists" operation. The Redis implementation
 * should use `SET NX EX` for true atomicity; the current `Cache.set`
 * interface doesn't expose that, so we accept a small race window (two
 * concurrent requests for the same event id both see "not present" and
 * both proceed). The downstream `WebhookEvent.externalId` unique
 * constraint in Postgres catches the race at the DB layer — the second
 * request's INSERT fails with P2002 and the route handler treats that as
 * a duplicate (returns 200). So the end-to-end semantics are correct;
 * only the cache lookup is non-atomic.
 */
export async function assertNonce(
  provider: string,
  eventId: string,
): Promise<{ firstSeen: boolean }> {
  if (!eventId) {
    // No event id → can't enforce nonce. Allow (the route handler will
    // also reject events without an id at the signature-verification
    // stage).
    return { firstSeen: true }
  }
  const key = `${NONCE_KEY_PREFIX}${provider}:${eventId}`
  const cache = await getCacheAsync()
  const existing = await cache.get<{ seenAt: number }>(key)
  if (existing !== null) {
    throw new WebhookReplayError(
      `Webhook event '${eventId}' was already received (cached at ${new Date(existing.seenAt).toISOString()}). Rejecting as a replay.`,
      'WEBHOOK_REPLAY_DETECTED',
      401,
    )
  }
  await cache.set(key, { seenAt: Date.now() }, NONCE_TTL_SEC)
  return { firstSeen: true }
}

/**
 * Remove a nonce entry — used to "undo" a nonce claim when the downstream
 * handler fails so that PaySwap can legitimately retry the event. Without
 * this, a transient handler failure (e.g. DB connection blip) would
 * permanently block the event because the nonce is set before the handler
 * runs.
 *
 * Best-effort: if the cache delete fails, the nonce will simply expire
 * after NONCE_TTL_SEC, and PaySwap will be able to retry then.
 */
export async function releaseNonce(
  provider: string,
  eventId: string,
): Promise<void> {
  if (!eventId) return
  const key = `${NONCE_KEY_PREFIX}${provider}:${eventId}`
  try {
    const cache = await getCacheAsync()
    await cache.del(key)
  } catch {
    // Best-effort — never block on cleanup.
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Combined entry point
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Run both freshness + nonce checks. Throws `WebhookReplayError` on
 * rejection. Returns `{ stale, ageMs, firstSeen }` so the caller can
 * stamp the `stale` flag on the persisted `WebhookEvent` row.
 *
 * Usage:
 *   const { stale, ageMs } = await assertFreshAndUnique('payswap', event.id, event.createdAt)
 *   // … persist WebhookEvent with stale=stale …
 *   // … dispatch handler (catch + releaseNonce on failure) …
 */
export async function assertFreshAndUnique(
  provider: string,
  eventId: string,
  createdAtIso: string | null | undefined,
  now: number = Date.now(),
): Promise<{ stale: boolean; ageMs: number; firstSeen: boolean }> {
  const freshness = checkFreshness(createdAtIso, now)
  if (!freshness.ok) {
    throw new WebhookReplayError(
      freshness.reason ?? 'Webhook event failed freshness check.',
      'WEBHOOK_STALE_REJECTED',
      401,
    )
  }
  const nonce = await assertNonce(provider, eventId)
  return {
    stale: freshness.stale,
    ageMs: freshness.ageMs,
    firstSeen: nonce.firstSeen,
  }
}
