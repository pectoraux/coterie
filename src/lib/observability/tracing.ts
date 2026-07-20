/**
 * Request tracing — request id + correlation id helpers.
 *
 * The composable API middleware in `src/lib/api/middleware.ts` already
 * generates + stamps these on every request. This module re-exports the
 * canonical helpers so other parts of the codebase (workers, audit log,
 * outbound HTTP clients) can read them without duplicating the logic.
 *
 * Server-only.
 */

import { newRequestId } from '@/lib/crypto'

export interface TraceableRequest {
  headers: {
    get(name: string): string | null
  }
}

/**
 * Read or generate the request id. Falls back to `crypto.randomBytes`
 * (via `newRequestId`) when the `x-request-id` header is absent.
 */
export function getRequestId(req: TraceableRequest): string {
  const header = req.headers.get('x-request-id')
  if (header && header.length > 0) return header
  return newRequestId()
}

/**
 * Read or derive the correlation id. If `x-correlation-id` is absent,
 * the correlation id is set to the request id — so a single request
 * always carries both, and downstream services can chain on either.
 */
export function getCorrelationId(req: TraceableRequest, requestId: string): string {
  const header = req.headers.get('x-correlation-id')
  if (header && header.length > 0) return header
  return requestId
}

/**
 * Stamp an outbound fetch request with the current trace context, so
 * downstream services receive the same `x-request-id` /
 * `x-correlation-id` headers.
 */
export function withTraceHeaders(
  init: RequestInit,
  ctx: { requestId: string; correlationId: string },
): RequestInit {
  const headers = new Headers(init.headers)
  if (!headers.has('x-request-id')) headers.set('x-request-id', ctx.requestId)
  if (!headers.has('x-correlation-id'))
    headers.set('x-correlation-id', ctx.correlationId)
  return { ...init, headers }
}
