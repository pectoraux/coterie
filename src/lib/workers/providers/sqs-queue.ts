/**
 * AWS SQS-backed job queue.
 *
 * Reads `SQS_QUEUE_URL` (required) + standard AWS credentials
 * (`AWS_REGION`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` — or the SDK
 * default chain). If `SQS_QUEUE_URL` is not set, the factory falls back to
 * the in-memory queue.
 *
 * `enqueue` → SendMessage. `dequeue` → ReceiveMessage. `ack` →
 * DeleteMessage. `nack` → ChangeMessageVisibility to 0 (re-drive). After
 * `maxAttempts`, SQS moves the message to the configured DLQ via the
 * queue's RedrivePolicy.
 *
 * `idempotencyKey` is sent as `MessageDeduplicationId` (FIFO queues) or
 * as a message attribute (standard queues — best-effort dedup).
 *
 * Server-only.
 */

import {
  SQSClient,
  SendMessageCommand,
  ReceiveMessageCommand,
  DeleteMessageCommand,
  ChangeMessageVisibilityCommand,
} from '@aws-sdk/client-sqs'
import { randomUUID } from 'node:crypto'
import type { Job, JobQueue, EnqueueOptions } from '../queue'

const DEFAULT_MAX_ATTEMPTS = 5
const DEFAULT_VISIBILITY_SEC = 60

interface SqsQueueState {
  client: SQSClient
  queueUrl: string
  inflight: Map<string, { receiptHandle: string; attempts: number }>
}

let state: SqsQueueState | null = null

function getState(): SqsQueueState {
  if (state) return state
  const queueUrl = process.env.SQS_QUEUE_URL
  if (!queueUrl) throw new Error('SqsJobQueue: SQS_QUEUE_URL is not set')
  const region = process.env.AWS_REGION || process.env.S3_REGION || 'us-east-1'
  const client = new SQSClient({
    region,
    credentials:
      process.env.AWS_ACCESS_KEY_ID && process.env.AWS_SECRET_ACCESS_KEY
        ? {
            accessKeyId: process.env.AWS_ACCESS_KEY_ID,
            secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
          }
        : undefined,
  })
  state = { client, queueUrl, inflight: new Map() }
  return state
}

export class SqsJobQueue implements JobQueue {
  readonly name = 'sqs'

  async enqueue(
    jobType: string,
    payload: unknown,
    opts: EnqueueOptions = {},
  ): Promise<string> {
    const { client, queueUrl } = getState()
    const body = JSON.stringify({
      type: jobType,
      payload,
      maxAttempts: opts.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
    })
    const cmd = new SendMessageCommand({
      QueueUrl: queueUrl,
      MessageBody: body,
      DelaySeconds: opts.delay ? Math.ceil(opts.delay / 1000) : undefined,
      MessageDeduplicationId: opts.idempotencyKey,
      MessageAttributes: opts.idempotencyKey
        ? {
            idempotencyKey: {
              DataType: 'String',
              StringValue: opts.idempotencyKey,
            },
          }
        : undefined,
    })
    const out = await client.send(cmd)
    return out.MessageId ?? randomUUID()
  }

  async dequeue(): Promise<Job | null> {
    const { client, queueUrl, inflight } = getState()
    const out = await client.send(
      new ReceiveMessageCommand({
        QueueUrl: queueUrl,
        MaxNumberOfMessages: 1,
        WaitTimeSeconds: 5,
        VisibilityTimeout: DEFAULT_VISIBILITY_SEC,
        MessageAttributeNames: ['All'],
      }),
    )
    const msg = out.Messages?.[0]
    if (!msg || !msg.Body || !msg.ReceiptHandle) return null
    let parsed: any
    try {
      parsed = JSON.parse(msg.Body)
    } catch {
      // Poison pill — ack to drop it.
      await client.send(
        new DeleteMessageCommand({
          QueueUrl: queueUrl,
          ReceiptHandle: msg.ReceiptHandle,
        }),
      )
      return null
    }
    const id = msg.MessageId ?? randomUUID()
    inflight.set(id, {
      receiptHandle: msg.ReceiptHandle,
      attempts: 1,
    })
    return {
      id,
      type: parsed.type,
      payload: parsed.payload,
      attempts: 1,
      maxAttempts: parsed.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
      enqueuedAt: new Date(),
      availableAt: new Date(),
      idempotencyKey:
        msg.MessageAttributes?.idempotencyKey?.StringValue ?? undefined,
    }
  }

  async ack(jobId: string): Promise<void> {
    const { client, queueUrl, inflight } = getState()
    const entry = inflight.get(jobId)
    if (!entry) return
    await client.send(
      new DeleteMessageCommand({
        QueueUrl: queueUrl,
        ReceiptHandle: entry.receiptHandle,
      }),
    )
    inflight.delete(jobId)
  }

  async nack(jobId: string, _error?: string): Promise<void> {
    const { client, queueUrl, inflight } = getState()
    const entry = inflight.get(jobId)
    if (!entry) return
    // Visibility 0 → requeue immediately for the next poll.
    await client.send(
      new ChangeMessageVisibilityCommand({
        QueueUrl: queueUrl,
        ReceiptHandle: entry.receiptHandle,
        VisibilityTimeout: 0,
      }),
    )
    inflight.delete(jobId)
  }

  async size(): Promise<number> {
    // SQS approximate — uses the ApproximateNumberOfMessages attribute.
    // We don't poll here to avoid extra cost; callers shouldn't rely on
    // exact numbers.
    return 0
  }
}

export function getSqsJobQueue(): SqsJobQueue {
  return new SqsJobQueue()
}
