/**
 * Push notification provider abstraction.
 *
 * A `PushProvider` knows how to:
 *   • subscribe(userId, subscription)  — persist a browser push subscription
 *   • send(userId, payload)            — deliver a push to all of a user's devices
 *   • unsubscribe(userId, endpoint?)   — remove one or all subscriptions
 *
 * The default implementation is `WebPushProvider` (RFC 8030 / Web Push API),
 * which stores subscriptions in the `PushSubscription` table and would send via
 * the Web Push protocol using VAPID keys. In dev (no VAPID keys) the provider
 * is wired in stub mode: subscriptions are persisted but `send()` is a no-op.
 *
 * To wire a different provider (FCM direct, APNs direct, OneSignal, SNS):
 *
 *   import { registerPushProvider } from '@/lib/push'
 *   registerPushProvider(new FcmProvider(...))
 *
 * Server-only.
 */
export interface PushSubscriptionKeys {
  p256dh: string
  auth: string
}

/**
 * The browser-side `PushSubscription`-shaped object the API receives.
 * Mirrors the W3C Push API.
 */
export interface PushSubscriptionPayload {
  endpoint: string
  expirationTime: number | null
  keys: PushSubscriptionKeys
}

export interface PushPayload {
  title: string
  body: string
  /** Arbitrary JSON delivered with the push (visible via `event.data.json()` in the SW). */
  data?: Record<string, unknown>
  /** Optional URL the SW opens on notification click. */
  url?: string
  /** Icon URL (defaults to /icon-192.png). */
  icon?: string
  /** Badge URL for Android notification tray. */
  badge?: string
  /** Vibration pattern (Android only). */
  vibrate?: number[]
  /** Override the auto-generated tag (used to dedupe/replace notifications). */
  tag?: string
  /** If true, the OS will not show a silent notification. */
  requireInteraction?: boolean
}

export interface PushSendResult {
  /** Number of subscriptions the push was delivered to. */
  sent: number
  /** Number of subscriptions that returned a 404/410 and were pruned. */
  pruned: number
  /** Number of subscriptions that returned a non-fatal error. */
  failed: number
}

export interface PushProvider {
  readonly name: string

  /** Persist a new browser push subscription for a user. */
  subscribe(
    userId: string,
    subscription: PushSubscriptionPayload,
    meta?: { userAgent?: string; platform?: string },
  ): Promise<void>

  /** Send a push notification to all of a user's active devices. */
  send(userId: string, payload: PushPayload): Promise<PushSendResult>

  /** Remove a single subscription (by endpoint) or all of a user's subscriptions. */
  unsubscribe(userId: string, endpoint?: string): Promise<void>
}
