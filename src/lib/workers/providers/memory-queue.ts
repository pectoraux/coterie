/**
 * In-process MemoryJobQueue — the default provider.
 *
 * Stores jobs in an in-memory array. Supports:
 *   - delayed enqueue (via `availableAt`)
 *   - idempotency keys (dedupes within a 1h window)
 *   - exponential backoff on nack (1s, 2s, 4s, 8s, 16s)
 *   - dead-letter after `maxAttempts` (logged via AuditLog)
 *
 * Singleton — get via `getQueue()` in `../factory.ts`.
 *
 * Server-only.
 */

import { randomUUID } from 'node:crypto'
import type { Job, JobQueue, EnqueueOptions } from '../queue'
import { auditLog } from '@/lib/audit'

const IDEMPOTENCY_TTL_MS = 60 * 60 * 1000 // 1 hour

interface InternalJob extends Job {
  /** Set when moved to dead-letter — prevents further dequeue. */
  deadLettered?: boolean
}

export class MemoryJobQueue implements JobQueue {
  readonly name = 'memory'
  private readonly jobs: Map<string, InternalJob> = new Map()
  private readonly idempotencyIndex: Map<string, { jobId: string; ts: number }> = new Map()

  async enqueue(
    jobType: string,
    payload: unknown,
    opts: EnqueueOptions = {},
  ): Promise<string> {
    // Idempotency dedupe.
    if (opts.idempotencyKey) {
      const existing = this.idempotencyIndex.get(opts.idempotencyKey)
      if (existing && Date.now() - existing.ts < IDEMPOTENCY_TTL_MS) {
        const job = this.jobs.get(existing.jobId)
        if (job && !job.deadLettered) {
          return existing.jobId
        }
      }
    }

    const id = randomUUID()
    const now = new Date()
    const availableAt = new Date(now.getTime() + (opts.delay ?? 0))
    const job: InternalJob = {
      id,
      type: jobType,
      payload,
      attempts: 0,
      maxAttempts: opts.maxAttempts ?? 5,
      enqueuedAt: now,
      availableAt,
      idempotencyKey: opts.idempotencyKey,
    }
    this.jobs.set(id, job)
    if (opts.idempotencyKey) {
      this.idempotencyIndex.set(opts.idempotencyKey, { jobId: id, ts: Date.now() })
    }
    return id
  }

  async dequeue(): Promise<Job | null> {
    const now = Date.now()
    // Pick the oldest visible job (FIFO by availableAt).
    let candidate: InternalJob | null = null
    for (const job of this.jobs.values()) {
      if (job.deadLettered) continue
      if (job.availableAt.getTime() > now) continue
      if (!candidate || job.availableAt.getTime() < candidate.availableAt.getTime()) {
        candidate = job
      }
    }
    if (!candidate) return null
    candidate.attempts += 1
    // Mark as invisible until nack/ack by pushing availableAt forward.
    candidate.availableAt = new Date(now + 60_000)
    return candidate
  }

  async ack(jobId: string): Promise<void> {
    const job = this.jobs.get(jobId)
    if (!job) return
    this.jobs.delete(jobId)
    if (job.idempotencyKey) {
      this.idempotencyIndex.delete(job.idempotencyKey)
    }
  }

  async nack(jobId: string, error?: string): Promise<void> {
    const job = this.jobs.get(jobId)
    if (!job) return
    if (job.attempts >= job.maxAttempts) {
      // Dead-letter.
      job.deadLettered = true
      this.jobs.delete(jobId)
      if (job.idempotencyKey) {
        this.idempotencyIndex.delete(job.idempotencyKey)
      }
      try {
        await auditLog({
          action: 'worker.dead_letter',
          entityType: 'Job',
          entityId: job.id,
          actorId: null,
          outcome: 'failure',
          reason: error || 'max attempts exceeded',
          after: {
            jobType: job.type,
            attempts: job.attempts,
            maxAttempts: job.maxAttempts,
            payload: job.payload,
            enqueuedAt: job.enqueuedAt.toISOString(),
          },
        })
      } catch {
        // swallow
      }
      return
    }
    // Exponential backoff: 1s, 2s, 4s, 8s, 16s.
    const backoffMs = 1000 * Math.pow(2, Math.max(0, job.attempts - 1))
    job.availableAt = new Date(Date.now() + backoffMs)
    job.lastError = error
  }

  async size(): Promise<number> {
    const now = Date.now()
    let count = 0
    for (const job of this.jobs.values()) {
      if (job.deadLettered) continue
      if (job.availableAt.getTime() <= now) count += 1
    }
    return count
  }

  /** Test-only — wipe all jobs. */
  clear(): void {
    this.jobs.clear()
    this.idempotencyIndex.clear()
  }
}
