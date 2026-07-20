/**
 * Queue factory + singleton cache.
 *
 * Resolves a {@link JobQueue} based on the `QUEUE_PROVIDER` env var
 * (`memory | redis | sqs | cloudtasks`, default `memory`).
 *
 * For `redis`, requires `REDIS_URL`. For `sqs`, requires `SQS_QUEUE_URL`.
 * If the required env is missing, falls back to `memory` (logged) so dev
 * always works.
 *
 * Cached per-process.
 *
 * Server-only.
 */

import type { JobQueue } from './queue'
import { MemoryJobQueue } from './providers/memory-queue'

export type QueueProviderName = 'memory' | 'redis' | 'sqs' | 'cloudtasks'

let cached: JobQueue | null = null
let pending: Promise<JobQueue> | null = null

function resolveName(): QueueProviderName {
  const raw = (process.env.QUEUE_PROVIDER || 'memory').toLowerCase()
  if (raw === 'memory' || raw === 'redis' || raw === 'sqs' || raw === 'cloudtasks') {
    return raw
  }
  return 'memory'
}

/**
 * Synchronous accessor — returns the cached instance, or constructs a
 * `MemoryJobQueue` synchronously if no async provider has been resolved
 * yet. Use this for hot paths where the queue MUST be available
 * immediately (worker runner, dev). For the very first call, prefer
 * `getQueueAsync()` which can instantiate Redis/SQS providers.
 */
export function getQueue(): JobQueue {
  if (cached) return cached
  // Synchronous fallback — only the memory provider can be constructed
  // without async imports.
  const name = resolveName()
  if (name === 'redis' || name === 'sqs' || name === 'cloudtasks') {
    // Trigger async resolution in the background; return memory for now.
    if (!pending) {
      pending = getQueueAsync().catch(() => new MemoryJobQueue())
    }
    cached = new MemoryJobQueue()
    // Replace the cached instance once the async provider resolves.
    pending
      .then((q) => {
        cached = q
      })
      .catch(() => {
        /* keep memory fallback */
      })
    return cached
  }
  cached = new MemoryJobQueue()
  return cached
}

/** Async accessor — instantiates the configured provider lazily. */
export async function getQueueAsync(): Promise<JobQueue> {
  if (cached) return cached
  const name = resolveName()
  try {
    if (name === 'redis' && process.env.REDIS_URL) {
      const { RedisJobQueue } = await import('./providers/redis-queue')
      cached = new RedisJobQueue()
    } else if (name === 'sqs' && process.env.SQS_QUEUE_URL) {
      const { SqsJobQueue } = await import('./providers/sqs-queue')
      cached = new SqsJobQueue()
    } else if (name === 'cloudtasks') {
      if (process.env.NODE_ENV !== 'production') {
        console.warn('[queue] cloudtasks provider not yet implemented — falling back to memory')
      }
      cached = new MemoryJobQueue()
    } else {
      if (name !== 'memory' && process.env.NODE_ENV !== 'production') {
        console.warn(
          `[queue] QUEUE_PROVIDER=${name} but required env not set — falling back to memory`,
        )
      }
      cached = new MemoryJobQueue()
    }
  } catch (err) {
    console.error(`[queue] failed to instantiate ${name} provider — falling back to memory:`, err)
    cached = new MemoryJobQueue()
  }
  return cached
}

/** Test-only escape hatch. */
export function resetQueueCache(): void {
  cached = null
}
