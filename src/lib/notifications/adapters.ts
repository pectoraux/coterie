/**
 * Notification channel adapters.
 *
 * Real-world adapters would call FCM/APNs (push), SES/SendGrid (email), Twilio
 * (sms), or POST to a configured webhook URL. In this environment we ship
 * pluggable no-op adapters that simply mark the notification as delivered —
 * they exist so the notification pipeline is end-to-end testable without
 * external credentials. A `consoleLogAdapter` is also provided for dev.
 *
 * To swap in a real adapter:
 *
 *   import { registerChannelAdapter } from '@/lib/notifications'
 *   registerChannelAdapter('push', myFcmAdapter)
 *
 * Server-only. No routes. No tests.
 */

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

export type NotificationChannelName =
  | 'push'
  | 'email'
  | 'sms'
  | 'webhook'
  | 'console'

/** The payload handed to a channel adapter for delivery. */
export interface NotificationDeliveryPayload {
  userId: string
  channel: string
  type: string
  title: string
  body: string
  data?: Record<string, unknown>
  /** Set for the `webhook` channel (from NotificationPreference.webhookUrl). */
  webhookUrl?: string | null
  /** The Notification row id — adapters may reference it for idempotency. */
  notificationId?: string
}

export interface NotificationDeliveryResult {
  delivered: boolean
  /** Provider message id / reference, when available. */
  providerRef?: string
  error?: string
}

/**
 * Adapter contract. Implementations MUST be idempotent on `notificationId`
 * (a redelivered notification should not produce two pushes / emails).
 */
export interface NotificationChannelAdapter {
  name: string
  send(
    payload: NotificationDeliveryPayload,
  ): Promise<NotificationDeliveryResult>
}

// ─────────────────────────────────────────────────────────────────────────────
// No-op adapters (default registry)
// ─────────────────────────────────────────────────────────────────────────────

export const noopPushAdapter: NotificationChannelAdapter = {
  name: 'push',
  async send() {
    return { delivered: true, providerRef: 'noop' }
  },
}

export const noopEmailAdapter: NotificationChannelAdapter = {
  name: 'email',
  async send() {
    return { delivered: true, providerRef: 'noop' }
  },
}

export const noopSmsAdapter: NotificationChannelAdapter = {
  name: 'sms',
  async send() {
    return { delivered: true, providerRef: 'noop' }
  },
}

export const noopWebhookAdapter: NotificationChannelAdapter = {
  name: 'webhook',
  async send(payload) {
    // In production this would POST to payload.webhookUrl with HMAC signing.
    // Here we just succeed.
    return { delivered: true, providerRef: 'noop' }
  },
}

// ─────────────────────────────────────────────────────────────────────────────
// Console adapter (dev only)
// ─────────────────────────────────────────────────────────────────────────────

export const consoleLogAdapter: NotificationChannelAdapter = {
  name: 'console',
  async send(payload) {
    console.log(
      `[notify:${payload.channel}] → user=${payload.userId} type=${payload.type} title="${payload.title}" body="${payload.body}"`,
    )
    return { delivered: true, providerRef: 'console' }
  },
}
