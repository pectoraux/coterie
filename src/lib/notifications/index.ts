/**
 * Notification service.
 *
 * `notify(userId, { type, title, body, data?, channels? })` is the single
 * entry point business code uses. It:
 *   1. Loads (or creates) the user's NotificationPreference.
 *   2. Computes the enabled channels (in_app is always on).
 *   3. For each channel, creates a `Notification` row.
 *      - in_app rows are created directly in `delivered` state (the app
 *        bell-icon feed reads them).
 *      - push/email/sms/webhook rows are created in `sent` state, handed to
 *        the registered channel adapter, then flipped to `delivered` (or
 *        `failed` on adapter error). With the default noop adapters this
 *        means every channel is marked `sent` + `delivered` — real adapters
 *        can be swapped in via `registerChannelAdapter`.
 *
 * Also exports: `notifyMany`, `markRead`, `listNotifications`,
 * `setNotificationPreferences`, `registerChannelAdapter`.
 *
 * Server-only. No routes. No tests.
 */

import { db } from '@/lib/db'
import type {
  Notification,
  NotificationPreference,
  Prisma,
} from '@prisma/client'
import type { PrismaTransaction } from '@/lib/events/bus'
import {
  noopPushAdapter,
  noopEmailAdapter,
  noopSmsAdapter,
  noopWebhookAdapter,
  consoleLogAdapter,
  type NotificationChannelAdapter,
  type NotificationDeliveryPayload,
} from './adapters'

// Re-export public adapter types so callers can import everything from
// '@/lib/notifications'.
export type {
  NotificationChannelAdapter,
  NotificationDeliveryPayload,
  NotificationDeliveryResult,
  NotificationChannelName,
} from './adapters'

// ─────────────────────────────────────────────────────────────────────────────
// Adapter registry
// ─────────────────────────────────────────────────────────────────────────────

const adapters = new Map<string, NotificationChannelAdapter>()

export function registerChannelAdapter(
  name: string,
  adapter: NotificationChannelAdapter,
): void {
  adapters.set(name, adapter)
}

export function getChannelAdapter(
  name: string,
): NotificationChannelAdapter | undefined {
  return adapters.get(name)
}

// Register the default noop adapters. These are idempotent — calling
// registerChannelAdapter on the same name simply replaces the entry.
registerChannelAdapter('push', noopPushAdapter)
registerChannelAdapter('email', noopEmailAdapter)
registerChannelAdapter('sms', noopSmsAdapter)
registerChannelAdapter('webhook', noopWebhookAdapter)
if (process.env.NODE_ENV !== 'production') {
  registerChannelAdapter('console', consoleLogAdapter)
}

// ─────────────────────────────────────────────────────────────────────────────
// notify
// ─────────────────────────────────────────────────────────────────────────────

export interface NotifyPayload {
  type: string
  title: string
  body: string
  data?: Record<string, unknown>
  /** Override the user's enabled channels. */
  channels?: string[]
}

function computeChannels(prefs: NotificationPreference): string[] {
  const channels: string[] = ['in_app'] // in_app is always on
  if (prefs.push) channels.push('push')
  if (prefs.email) channels.push('email')
  if (prefs.sms) channels.push('sms')
  if (prefs.webhook) channels.push('webhook')
  return channels
}

async function ensurePreferences(
  tx: PrismaTransaction | null,
  userId: string,
): Promise<NotificationPreference> {
  const findOrCreate = async (tx2: PrismaTransaction) => {
    const existing = await tx2.notificationPreference.findUnique({
      where: { userId },
    })
    if (existing) return existing
    return tx2.notificationPreference.create({ data: { userId } })
  }
  if (tx) return findOrCreate(tx)
  return db.$transaction(findOrCreate)
}

export async function notify(
  userId: string,
  payload: NotifyPayload,
  opts: { tx?: PrismaTransaction | null } = {},
): Promise<void> {
  const prefs = await ensurePreferences(opts.tx ?? null, userId)
  const channels = payload.channels ?? computeChannels(prefs)
  const dataStr = payload.data ? JSON.stringify(payload.data) : null

  for (const channel of channels) {
    if (channel === 'in_app') {
      // In-app notifications are immediately "delivered" — the feed reads them.
      await db.notification.create({
        data: {
          userId,
          channel,
          type: payload.type,
          title: payload.title,
          body: payload.body,
          data: dataStr,
          state: 'delivered',
          sentAt: new Date(),
        },
      })
      continue
    }

    // Non-in_app: create as 'sent', dispatch via adapter, then mark delivered/failed.
    const notification = await db.notification.create({
      data: {
        userId,
        channel,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        data: dataStr,
        state: 'sent',
        sentAt: new Date(),
      },
    })

    const adapter = adapters.get(channel)
    if (!adapter) {
      // No adapter registered — mark delivered (pluggable default).
      await db.notification.update({
        where: { id: notification.id },
        data: { state: 'delivered' },
      })
      continue
    }

    try {
      const result = await adapter.send({
        userId,
        channel,
        type: payload.type,
        title: payload.title,
        body: payload.body,
        data: payload.data,
        webhookUrl: prefs.webhookUrl,
        notificationId: notification.id,
      })
      await db.notification.update({
        where: { id: notification.id },
        data: {
          state: result.delivered ? 'delivered' : 'failed',
        },
      })
    } catch {
      await db.notification
        .update({
          where: { id: notification.id },
          data: { state: 'failed' },
        })
        .catch(() => {
          /* best-effort */
        })
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// notifyMany
// ─────────────────────────────────────────────────────────────────────────────

export async function notifyMany(
  userIds: string[],
  payload: NotifyPayload,
  opts: { tx?: PrismaTransaction | null } = {},
): Promise<void> {
  // Fan out concurrently; a single user failure must not abort the batch.
  await Promise.all(
    userIds.map((id) =>
      notify(id, payload, opts).catch(() => {
        /* swallow — best-effort fan-out */
      }),
    ),
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// markRead
// ─────────────────────────────────────────────────────────────────────────────

export async function markRead(
  notificationId: string,
  userId: string,
): Promise<{ updated: number }> {
  const result = await db.notification.updateMany({
    where: {
      id: notificationId,
      userId,
      readAt: null,
    },
    data: { readAt: new Date() },
  })
  return { updated: result.count }
}

// ─────────────────────────────────────────────────────────────────────────────
// listNotifications
// ─────────────────────────────────────────────────────────────────────────────

export interface ListNotificationsOptions {
  unreadOnly?: boolean
  /** Defaults to 'in_app' (the feed). Pass null/'' to return all channels. */
  channel?: string | null
  pagination?: {
    cursor?: string
    limit?: number
  }
}

export interface PaginatedNotifications {
  items: Notification[]
  nextCursor: string | null
  hasMore: boolean
  unreadCount: number
}

export async function listNotifications(
  userId: string,
  opts: ListNotificationsOptions = {},
): Promise<PaginatedNotifications> {
  const limit = Math.max(1, Math.min(opts.pagination?.limit ?? 50, 200))
  const where: Prisma.NotificationWhereInput = { userId }
  if (opts.unreadOnly) where.readAt = null
  if (opts.channel !== undefined && opts.channel !== null && opts.channel !== '') {
    where.channel = opts.channel
  } else if (opts.channel === undefined) {
    // Default to the in-app feed.
    where.channel = 'in_app'
  }

  const [rows, unreadCount] = await Promise.all([
    db.notification.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      take: limit + 1,
      cursor: opts.pagination?.cursor
        ? { id: opts.pagination.cursor }
        : undefined,
      skip: opts.pagination?.cursor ? 1 : 0,
    }),
    db.notification.count({
      where: { userId, channel: 'in_app', readAt: null },
    }),
  ])

  const hasMore = rows.length > limit
  const items = hasMore ? rows.slice(0, limit) : rows
  const last = items[items.length - 1]
  const nextCursor = hasMore && last ? last.id : null
  return { items, nextCursor, hasMore, unreadCount }
}

// ─────────────────────────────────────────────────────────────────────────────
// setNotificationPreferences
// ─────────────────────────────────────────────────────────────────────────────

export interface NotificationPreferenceInput {
  inApp?: boolean
  push?: boolean
  email?: boolean
  sms?: boolean
  webhook?: boolean
  webhookUrl?: string | null
  categories?: Record<string, unknown>
}

export async function setNotificationPreferences(
  userId: string,
  prefs: NotificationPreferenceInput,
): Promise<NotificationPreference> {
  const data: Prisma.NotificationPreferenceUpsertArgs['create'] = { userId }
  if (prefs.inApp !== undefined) data.inApp = prefs.inApp
  if (prefs.push !== undefined) data.push = prefs.push
  if (prefs.email !== undefined) data.email = prefs.email
  if (prefs.sms !== undefined) data.sms = prefs.sms
  if (prefs.webhook !== undefined) data.webhook = prefs.webhook
  if (prefs.webhookUrl !== undefined) data.webhookUrl = prefs.webhookUrl
  if (prefs.categories !== undefined) data.categories = JSON.stringify(prefs.categories)

  const update: Prisma.NotificationPreferenceUpsertArgs['update'] = {}
  if (prefs.inApp !== undefined) update.inApp = prefs.inApp
  if (prefs.push !== undefined) update.push = prefs.push
  if (prefs.email !== undefined) update.email = prefs.email
  if (prefs.sms !== undefined) update.sms = prefs.sms
  if (prefs.webhook !== undefined) update.webhook = prefs.webhook
  if (prefs.webhookUrl !== undefined) update.webhookUrl = prefs.webhookUrl
  if (prefs.categories !== undefined)
    update.categories = JSON.stringify(prefs.categories)

  return db.notificationPreference.upsert({
    where: { userId },
    create: data,
    update,
  })
}

export async function getNotificationPreferences(
  userId: string,
): Promise<NotificationPreference | null> {
  return db.notificationPreference.findUnique({ where: { userId } })
}
