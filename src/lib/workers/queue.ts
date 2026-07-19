/**
 * Provider-agnostic job-queue abstraction.
 *
 * The Coterie background workers operate against this interface. Concrete
 * providers live under `./providers/*`:
 *   - `MemoryJobQueue` — in-process array (dev / default / serverless).
 *   - `RedisJobQueue`  — BullMQ-backed (single-instance production).
 *   - `SqsJobQueue`    — AWS SQS-backed (multi-region production).
 *
 * The interface is deliberately minimal: enqueue → dequeue → ack/nack.
 * Delayed scheduling, idempotency keys, and dead-letter handling are
 * modeled at this layer so all providers honour them.
 *
 * Server-only.
 */

export interface Job<T = unknown> {
  /** Unique job id (provider-issued). */
  id: string
  /** Job type — mapped to a registered handler via `registerWorker`. */
  type: string
  /** Arbitrary JSON payload (the handler decides what to expect). */
  payload: T
  /** Number of times this job has been attempted (1-based). */
  attempts: number
  /** Maximum attempts before dead-lettering. */
  maxAttempts: number
  /** When the job was originally enqueued. */
  enqueuedAt: Date
  /** When the job becomes available for dequeue (delay support). */
  availableAt: Date
  /** Optional idempotency key (caller-supplied) for deduplication. */
  idempotencyKey?: string
  /** Optional caller-supplied error from the most recent nack. */
  lastError?: string
}

export interface EnqueueOptions {
  /** Delay before the job becomes visible (milliseconds). */
  delay?: number
  /** Deduplication key — providers that support it will dedupe. */
  idempotencyKey?: string
  /** Maximum delivery attempts before dead-letter (default 5). */
  maxAttempts?: number
}

export interface JobQueue {
  /** Provider name — `'memory' | 'redis' | 'sqs'`. */
  readonly name: string

  /**
   * Enqueue a job. Returns the job id. If the queue is durable (Redis/SQS)
   * the job survives a process restart.
   */
  enqueue(jobType: string, payload: unknown, opts?: EnqueueOptions): Promise<string>

  /**
   * Claim the next available job. Returns `null` if no jobs are ready.
   * For non-memory providers, this may be a no-op (workers poll the
   * provider directly); the memory provider uses it to expose the queue.
   */
  dequeue(): Promise<Job | null>

  /** Acknowledge successful processing — removes the job. */
  ack(jobId: string): Promise<void>

  /**
   * Negative-acknowledge — requeue with exponential backoff. After
   * `maxAttempts`, the job is moved to the dead-letter sink (AuditLog
   * action `worker.dead_letter`).
   */
  nack(jobId: string, error?: string): Promise<void>

  /** Approximate queue depth (visible + delayed). */
  size(): Promise<number>
}
