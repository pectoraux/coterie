/**
 * notification-worker
 *
 * Processes pending Notifications (state='pending') and dispatches them
 * through the registered NotificationChannelAdapters. Pending in-app
 * notifications are already created in `delivered` state by `notify()`,
 * so this worker primarily handles push/email/sms/webhook channels that
 * need an external call.
 *
 * Job type: `notification.send`.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { getChannelAdapter } from '@/lib/notifications/index'
import type {
  NotificationChannelAdapter,
  NotificationDeliveryPayload,
} from '@/lib/notifications/adapters'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

const DEFAULT_BATCH = 100

interface NotificationSendPayload {
  notificationId?: string
}

// Re-dispatch pending notifications through their channel adapters.
// This is a safety net — `notify()` already dispatches synchronously.
// Useful when an adapter was misconfigured at write-time and is now fixed.
async function sendPendingNotifications(
  payload: NotificationSendPayload,
): Promise<void> {
  const where = payload.notificationId
    ? { id: payload.notificationId }
    : {
        state: 'pending',
      }

  const notifications = await db.notification.findMany({
    where,
    take: DEFAULT_BATCH,
    orderBy: { createdAt: 'asc' },
  })

  for (const n of notifications) {
    const adapter = getChannelAdapter(n.channel) as
      | NotificationChannelAdapter
      | undefined
    if (!adapter) {
      await db.notification.update({
        where: { id: n.id },
        data: { state: 'failed' },
      })
      continue
    }
    try {
      const parsed = n.data ? JSON.parse(n.data) : {}
      const payload: NotificationDeliveryPayload = {
        userId: n.userId,
        channel: n.channel,
        type: n.type,
        title: n.title,
        body: n.body,
        data: parsed,
        notificationId: n.id,
      }
      const result = await adapter.send(payload)
      await db.notification.update({
        where: { id: n.id },
        data: {
          state: result.delivered ? 'delivered' : 'failed',
          sentAt: new Date(),
          data: result.providerRef
            ? JSON.stringify({ ...parsed, providerRef: result.providerRef })
            : n.data,
        },
      })
    } catch (err: any) {
      await db.notification.update({
        where: { id: n.id },
        data: { state: 'failed' },
      })
      auditLog({
        action: 'notification.send.failed',
        entityType: 'Notification',
        entityId: n.id,
        actorId: null,
        outcome: 'failure',
        reason: err?.message ?? String(err),
        after: { userId: n.userId, channel: n.channel, type: n.type },
      }).catch(() => {
        /* swallow */
      })
    }
  }
}

registerWorker('notification.send', async (payload) => {
  await sendPendingNotifications((payload as NotificationSendPayload) ?? {})
})
