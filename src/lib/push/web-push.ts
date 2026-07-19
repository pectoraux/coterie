/**
 * WebPushProvider — RFC 8030 / Web Push API implementation.
 *
 * This is the standard browser push protocol used by Chrome, Firefox, Edge,
 * and Safari 16.4+ on iOS. Each browser vendor operates a push service:
 *
 *   • Chrome / Edge / Android Chrome  → Firebase Cloud Messaging (FCM)
 *   • Firefox                          → Mozilla AutoPush
 *   • Safari (macOS 13+ / iOS 16.4+)   → Apple Push Notification service (APNs)
 *
 * The provider stores subscriptions in the `PushSubscription` table and (when
 * VAPID keys are configured) sends pushes by POSTing an encrypted payload to
 * the subscription's `endpoint` URL, signed with the VAPID private key.
 *
 * ─── VAPID key setup ─────────────────────────────────────────────────────────
 *
 * Generate a keypair once per environment:
 *
 *   npx web-push generate-vapid-keys
 *
 * Store the output:
 *
 *   VAPID_PUBLIC_KEY="BGev...long base64url..."
 *   VAPID_PRIVATE_KEY="abc...short base64url..."
 *
 * The PUBLIC key is shipped to the browser (via GET /api/push/vapid-public) and
 * passed to `pushManager.subscribe({ applicationServerKey })`. The PRIVATE key
 * stays on the server and signs every push request.
 *
 * ─── Stub mode ───────────────────────────────────────────────────────────────
 *
 * When `VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY` are not set (the default in
 * dev), the provider still:
 *   • Persists subscriptions (so the UI flow is fully testable).
 *   • Skips the actual `send()` network call — `send()` returns
 *     `{ sent: 0, pruned: 0, failed: 0 }`.
 *
 * This keeps the dev environment dependency-free (no `web-push` npm install
 * required for the happy path).
 *
 * ─── Production wiring ───────────────────────────────────────────────────────
 *
 * Install the helper lib:
 *
 *   bun add web-push
 *
 * Then in the provider, replace the `sendOne()` stub with:
 *
 *   import webpush from 'web-push'
 *   webpush.setVapidDetails('mailto:ops@coterie.app', publicKey, privateKey)
 *   await webpush.sendNotification(subscription, JSON.stringify(payload))
 *
 * Server-only.
 */
import 'server-only'

import { db } from '@/lib/db'
import type {
  PushProvider,
  PushPayload,
  PushSendResult,
  PushSubscriptionPayload,
} from './types'

const VAPID_PUBLIC_KEY = process.env.VAPID_PUBLIC_KEY?.trim() || ''
const VAPID_PRIVATE_KEY = process.env.VAPID_PRIVATE_KEY?.trim() || ''
const VAPID_SUBJECT = process.env.VAPID_SUBJECT?.trim() || 'mailto:ops@coterie.app'

export class WebPushProvider implements PushProvider {
  readonly name = 'web-push'

  /** True when both VAPID env vars are present (i.e. real pushes can be sent). */
  get isConfigured(): boolean {
    return VAPID_PUBLIC_KEY.length > 0 && VAPID_PRIVATE_KEY.length > 0
  }

  /** Exposed for the browser to use as `applicationServerKey`. */
  get publicKey(): string {
    return VAPID_PUBLIC_KEY
  }

  get subject(): string {
    return VAPID_SUBJECT
  }

  async subscribe(
    userId: string,
    subscription: PushSubscriptionPayload,
    meta?: { userAgent?: string; platform?: string },
  ): Promise<void> {
    // Upsert on endpoint — a re-subscribe from the same browser should not
    // create a duplicate row, just refresh the keys + active flag.
    await db.pushSubscription.upsert({
      where: { endpoint: subscription.endpoint },
      create: {
        userId,
        endpoint: subscription.endpoint,
        payload: JSON.stringify(subscription),
        userAgent: meta?.userAgent ?? null,
        platform: meta?.platform ?? null,
        active: true,
      },
      update: {
        userId,
        payload: JSON.stringify(subscription),
        userAgent: meta?.userAgent ?? null,
        platform: meta?.platform ?? null,
        active: true,
        updatedAt: new Date(),
      },
    })
  }

  async unsubscribe(userId: string, endpoint?: string): Promise<void> {
    if (endpoint) {
      await db.pushSubscription.updateMany({
        where: { userId, endpoint },
        data: { active: false, updatedAt: new Date() },
      })
      return
    }
    await db.pushSubscription.updateMany({
      where: { userId },
      data: { active: false, updatedAt: new Date() },
    })
  }

  async send(userId: string, payload: PushPayload): Promise<PushSendResult> {
    const subs = await db.pushSubscription.findMany({
      where: { userId, active: true },
    })
    if (subs.length === 0) return { sent: 0, pruned: 0, failed: 0 }

    // Stub mode: no VAPID keys → just log + mark lastUsedAt, don't actually
    // POST to FCM/APNs.
    if (!this.isConfigured) {
      // Best-effort lastUsedAt update — don't block on it.
      db.pushSubscription
        .updateMany({
          where: { userId, active: true },
          data: { lastUsedAt: new Date() },
        })
        .catch(() => {})
      console.info(
        `[push] stub send → ${subs.length} subscription(s) for user ${userId}:`,
        payload.title,
      )
      return { sent: 0, pruned: 0, failed: 0 }
    }

    // Real send mode — fan out to every subscription endpoint.
    // We use allSettled so one dead endpoint doesn't abort the rest.
    const results = await Promise.allSettled(
      subs.map((s) => this.sendOne(s.payload, payload)),
    )

    let sent = 0
    let pruned = 0
    let failed = 0
    const pruneEndpoints: string[] = []

    results.forEach((r, i) => {
      const sub = subs[i]
      if (r.status === 'fulfilled') {
        sent++
      } else {
        const err = r.reason as { statusCode?: number }
        // 404 / 410 from the push service means the subscription is dead.
        if (err?.statusCode === 404 || err?.statusCode === 410) {
          pruned++
          pruneEndpoints.push(sub.endpoint)
        } else {
          failed++
        }
      }
    })

    if (pruneEndpoints.length > 0) {
      await db.pushSubscription.updateMany({
        where: { endpoint: { in: pruneEndpoints } },
        data: { active: false, updatedAt: new Date() },
      })
    }

    // Touch lastUsedAt on the survivors.
    await db.pushSubscription
      .updateMany({
        where: { userId, active: true },
        data: { lastUsedAt: new Date() },
      })
      .catch(() => {})

    return { sent, pruned, failed }
  }

  /**
   * Send a single push. When `web-push` is installed this becomes:
   *
   *   await webpush.sendNotification(parsed, JSON.stringify(payload), {
   *     vapidDetails: { subject: this.subject, publicKey, privateKey },
   *   })
   *
   * Until then, this throws a structured error so the caller can count it as
   * `failed` rather than crashing.
   */
  private async sendOne(
    storedPayload: string,
    _payload: PushPayload,
  ): Promise<void> {
    // Parse to validate shape; we don't actually use it in stub mode.
    JSON.parse(storedPayload)
    // If we reach here in stub mode it means isConfigured was true — but
    // `web-push` isn't installed. Throw a 503-style error so the caller
    // counts this as `failed` instead of silently succeeding.
    const err = new Error(
      'web-push npm package not installed. Run `bun add web-push` to enable real push delivery.',
    ) as Error & { statusCode?: number }
    err.statusCode = 503
    throw err
  }
}

// Singleton — provider is stateless aside from the VAPID env reads.
let singleton: WebPushProvider | null = null
export function getWebPushProvider(): WebPushProvider {
  if (!singleton) singleton = new WebPushProvider()
  return singleton
}
