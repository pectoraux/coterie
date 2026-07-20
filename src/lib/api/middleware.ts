/**
 * Composable API middleware system.
 *
 * Koa-style onion: each `Middleware` receives `(ctx, next)` and MUST call
 * `await next(ctx)` to continue the chain. The innermost `next` is the
 * route `Handler`. Middlewares listed earlier run outermost (first to
 * enter, last to exit), so they can wrap the entire downstream chain.
 *
 * Built-in middlewares:
 *   - `requestContext()`  — stamps requestId/correlationId/ip/userAgent + parses JSON body.
 *   - `rateLimit(opts)`   — in-memory sliding-window limiter keyed by ip+userId.
 *   - `errorBoundary()`   — catches all errors, logs them, returns problem+json.
 *   - `auditMiddleware()` — writes an audit row for non-GET 2xx responses.
 *   - `authMiddleware()`  — attaches `ctx.user` (throws 401/403).
 *   - `permissionMiddleware(key)` — checks a permission key (throws 403).
 *
 * Convenience: `apiHandler(handler, { middlewares?, auth?, permission? })`
 * wires the standard stack and is the ONE function routes should use.
 *
 * Server-only. No routes. No tests.
 */

import { newRequestId } from '@/lib/crypto'
import { auditLog } from '@/lib/audit'
import {
  getCurrentUser,
  AuthError,
} from '@/lib/auth/session'
import { userHasPermission } from '@/lib/auth/permissions'
import {
  ApiError,
  ForbiddenError,
  ValidationError,
  RateLimitError,
  NotFoundError,
  PaymentError,
  InsufficientFundsError,
  IdempotencyConflictError,
  InvalidTransitionError,
} from '@/lib/api/errors'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface ApiContext {
  req: Request
  user: { id: string; role: string; status: string } | null
  requestId: string
  correlationId: string
  ip: string
  userAgent: string
  body: any
}

export type Handler = (ctx: ApiContext) => Promise<Response>

export type Middleware = (ctx: ApiContext, next: Handler) => Promise<Response>

// ─────────────────────────────────────────────────────────────────────────────
// withMiddleware — the route handler adapter
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Compose a list of middlewares into a route-handler factory.
 *
 * Usage:
 *   export const POST = withMiddleware(requestContext(), errorBoundary())(async (ctx) => {
 *     return Response.json({ ok: true })
 *   })
 *
 * Or use `apiHandler` for the standard stack.
 */
export function withMiddleware(
  ...middlewares: Middleware[]
): (handler: Handler) => (req: Request) => Promise<Response> {
  return (handler: Handler) => {
    return async (req: Request): Promise<Response> => {
      const ctx: ApiContext = {
        req,
        user: null,
        requestId: '',
        correlationId: '',
        ip: '',
        userAgent: '',
        body: undefined,
      }
      // Compose: rightmost middleware wraps handler; leftmost runs outermost.
      let chain: Handler = handler
      for (let i = middlewares.length - 1; i >= 0; i--) {
        const mw = middlewares[i]!
        const downstream = chain
        chain = (c: ApiContext) => mw(c, downstream)
      }
      return chain(ctx)
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// problemJson helper
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a problem+json `Response` (RFC 7807) carrying the request's
 * `requestId` + `correlationId` for client-side correlation.
 */
export function problemJson(
  status: number,
  title: string,
  detail: string,
  ctx: { requestId: string; correlationId: string },
  extra?: Record<string, unknown>,
): Response {
  const body: Record<string, unknown> = {
    type: 'about:blank',
    title,
    status,
    detail,
    requestId: ctx.requestId,
    correlationId: ctx.correlationId,
    ...(extra ?? {}),
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// requestContext
// ─────────────────────────────────────────────────────────────────────────────

export function requestContext(): Middleware {
  return async (ctx, next) => {
    const req = ctx.req
    const requestId = req.headers.get('x-request-id') || newRequestId()
    const correlationId =
      req.headers.get('x-correlation-id') || requestId
    const xff = req.headers.get('x-forwarded-for')
    const ip =
      (xff ? xff.split(',')[0]!.trim() : '') ||
      req.headers.get('x-real-ip') ||
      ''
    const userAgent = req.headers.get('user-agent') || ''

    let body: any = undefined
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      try {
        // Clone so the original req body remains available if the handler
        // also wants to call req.json() (it shouldn't, but defensive).
        body = await req.clone().json()
      } catch {
        body = undefined
      }
    }

    return next({
      ...ctx,
      requestId,
      correlationId,
      ip,
      userAgent,
      body,
    })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// rateLimit — in-memory sliding-window limiter
// ─────────────────────────────────────────────────────────────────────────────

export interface RateLimitOptions {
  /** Sliding window length in milliseconds. */
  windowMs: number
  /** Max requests allowed within the window. */
  max: number
  /** Custom key function (defaults to `ip::userId`). */
  keyFn?: (ctx: ApiContext) => string
}

const buckets = new Map<string, number[]>()

/**
 * Factory returning a sliding-window rate-limit middleware. Keyed by
 * `ip::userId` by default. Returns a 429 problem+json with `retryAfter`
 * (seconds) when the quota is exceeded.
 */
export function rateLimit(opts: RateLimitOptions): Middleware {
  return async (ctx, next) => {
    const key = opts.keyFn
      ? opts.keyFn(ctx)
      : `${ctx.ip || 'unknown'}::${ctx.user?.id ?? 'anon'}`
    const now = Date.now()
    const windowStart = now - opts.windowMs
    const entries = (buckets.get(key) ?? []).filter((t) => t > windowStart)

    if (entries.length >= opts.max) {
      const oldest = entries.length > 0 ? Math.min(...entries) : now
      const retryAfterSec = Math.max(
        1,
        Math.ceil((oldest + opts.windowMs - now) / 1000),
      )
      return problemJson(
        429,
        'Too Many Requests',
        `Rate limit exceeded. Retry after ${retryAfterSec}s.`,
        ctx,
        { retryAfter: retryAfterSec },
      )
    }

    entries.push(now)
    buckets.set(key, entries)
    return next(ctx)
  }
}

/** Default limiter for general API endpoints: 100 req/min per ip+user. */
export const apiRateLimit = rateLimit({ windowMs: 60_000, max: 100 })

/** Stricter limiter for sign-in: 10 req/min per ip+user. */
export const authRateLimit = rateLimit({ windowMs: 60_000, max: 10 })

// ─────────────────────────────────────────────────────────────────────────────
// errorBoundary
// ─────────────────────────────────────────────────────────────────────────────

export function errorBoundary(): Middleware {
  return async (ctx, next) => {
    try {
      return await next(ctx)
    } catch (err) {
      return handleError(err, ctx)
    }
  }
}

function handleError(err: unknown, ctx: ApiContext): Response {
  // Log with requestId for correlation.
  const msg = err instanceof Error ? err.message : String(err)
  const stack = err instanceof Error ? err.stack : undefined
  console.error(
    `[errorBoundary] requestId=${ctx.requestId} correlationId=${ctx.correlationId} ${msg}`,
    stack ?? '',
  )

  // AuthError (from @/lib/auth/session) carries its own statusCode (401|403).
  if (err instanceof AuthError) {
    const status = err.statusCode
    return problemJson(
      status,
      status === 401 ? 'Unauthorized' : 'Forbidden',
      err.message,
      ctx,
    )
  }

  if (err instanceof ForbiddenError) {
    return problemJson(403, 'Forbidden', err.message, ctx, {
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    })
  }

  if (err instanceof NotFoundError) {
    return problemJson(404, 'Not Found', err.message, ctx, {
      code: 'NOT_FOUND',
    })
  }

  if (err instanceof InvalidTransitionError) {
    return problemJson(409, 'Conflict', err.message, ctx, {
      code: err.code,
      machine: err.machine,
      from: err.from,
      event: err.event,
    })
  }

  if (err instanceof IdempotencyConflictError) {
    return problemJson(409, 'Conflict', err.message, ctx, {
      code: 'IDEMPOTENCY_CONFLICT',
      ...(err.details ? { details: err.details } : {}),
    })
  }

  if (err instanceof InsufficientFundsError) {
    return problemJson(422, 'Unprocessable Entity', err.message, ctx, {
      code: 'INSUFFICIENT_FUNDS',
      ...(err.details ? { details: err.details } : {}),
    })
  }

  if (err instanceof PaymentError) {
    // PaymentError covers payment failures generally (422 by default for
    // the subclasses we care about; the base class may carry its own
    // statusCode).
    const status = err.statusCode >= 400 && err.statusCode < 600
      ? err.statusCode
      : 422
    return problemJson(status, paymentTitle(status), err.message, ctx, {
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    })
  }

  if (err instanceof ValidationError) {
    return problemJson(400, 'Bad Request', err.message, ctx, {
      code: 'VALIDATION_ERROR',
      fieldErrors: err.fieldErrors,
      ...(err.details ? { details: err.details } : {}),
    })
  }

  if (err instanceof RateLimitError) {
    return problemJson(429, 'Too Many Requests', err.message, ctx, {
      code: 'RATE_LIMIT_EXCEEDED',
      retryAfter: err.retryAfter,
    })
  }

  if (err instanceof ApiError) {
    return problemJson(err.statusCode, apiTitle(err.statusCode), err.message, ctx, {
      code: err.code,
      ...(err.details ? { details: err.details } : {}),
    })
  }

  // Generic / unknown error → 500.
  return problemJson(500, 'Internal Server Error', msg || 'Unexpected error', ctx, {
    code: 'INTERNAL_ERROR',
  })
}

function apiTitle(status: number): string {
  switch (status) {
    case 400:
      return 'Bad Request'
    case 401:
      return 'Unauthorized'
    case 403:
      return 'Forbidden'
    case 404:
      return 'Not Found'
    case 409:
      return 'Conflict'
    case 422:
      return 'Unprocessable Entity'
    case 429:
      return 'Too Many Requests'
    case 500:
      return 'Internal Server Error'
    default:
      return 'Error'
  }
}

function paymentTitle(status: number): string {
  if (status === 400) return 'Bad Request'
  if (status === 422) return 'Unprocessable Entity'
  return apiTitle(status)
}

// ─────────────────────────────────────────────────────────────────────────────
// auditMiddleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * For non-GET requests that resulted in a 2xx response, write an audit log
 * entry capturing the action (derived from method+path), actorId, ip,
 * userAgent, requestId, and outcome. Best-effort — never throws.
 */
export function auditMiddleware(): Middleware {
  return async (ctx, next) => {
    const response = await next(ctx)
    const method = ctx.req.method.toUpperCase()
    if (
      method !== 'GET' &&
      method !== 'HEAD' &&
      method !== 'OPTIONS' &&
      response.status >= 200 &&
      response.status < 300
    ) {
      const path = new URL(ctx.req.url, 'http://localhost').pathname
        .replace(/^\//, '')
        .replace(/\//g, '.')
      const action = `api.${method.toLowerCase()}.${path}`
      try {
        await auditLog({
          action,
          entityType: 'ApiRequest',
          entityId: ctx.requestId,
          actorId: ctx.user?.id ?? null,
          ip: ctx.ip || null,
          userAgent: ctx.userAgent || null,
          requestId: ctx.requestId,
          correlationId: ctx.correlationId,
          outcome: 'success',
        })
      } catch {
        // Best-effort — never block the response.
      }
    }
    return response
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// authMiddleware + permissionMiddleware
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Attach `ctx.user` from the server session. Throws 401 if not signed in,
 * 403 if suspended/locked.
 */
export function authMiddleware(): Middleware {
  return async (ctx, next) => {
    const user = await getCurrentUser()
    if (!user) {
      throw new AuthError(401, 'Authentication required.')
    }
    if (user.status === 'suspended') {
      throw new AuthError(403, 'Your account is suspended.')
    }
    if (user.status === 'locked') {
      throw new AuthError(403, 'Your account is locked.')
    }
    return next({
      ...ctx,
      user: {
        id: user.id,
        role: String(user.role),
        status: user.status,
      },
    })
  }
}

/**
 * Require that `ctx.user` has the given permission key. Must run after
 * `authMiddleware`. Throws 403 on denial.
 */
export function permissionMiddleware(key: string): Middleware {
  return async (ctx, next) => {
    if (!ctx.user) {
      throw new AuthError(401, 'Authentication required.')
    }
    const ok = await userHasPermission(ctx.user.id, key)
    if (!ok) {
      throw new AuthError(403, `Permission denied: ${key}`)
    }
    return next(ctx)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// apiHandler — the ONE function routes should use
// ─────────────────────────────────────────────────────────────────────────────

export interface ApiHandlerOptions {
  /** Extra middlewares to run after auth+permission, before rateLimit+audit. */
  middlewares?: Middleware[]
  /** If true (or `permission` is set), require an authenticated user. */
  auth?: boolean
  /** Permission key to check (implies auth). */
  permission?: string
}

/**
 * Wire the standard middleware stack and return a Next.js route handler.
 *
 * Order: requestContext → errorBoundary → [auth] → [permission] →
 *        [custom middlewares] → rateLimit → auditMiddleware → handler
 */
export function apiHandler(
  handler: Handler,
  opts: ApiHandlerOptions = {},
): (req: Request) => Promise<Response> {
  const mws: Middleware[] = [requestContext(), errorBoundary()]

  if (opts.auth || opts.permission) {
    mws.push(authMiddleware())
  }
  if (opts.permission) {
    mws.push(permissionMiddleware(opts.permission))
  }
  if (opts.middlewares && opts.middlewares.length > 0) {
    mws.push(...opts.middlewares)
  }
  mws.push(apiRateLimit, auditMiddleware())

  return withMiddleware(...mws)(handler)
}

// Re-export commonly-used types/helpers for route files.
export { AuthError, ValidationError, ApiError, ForbiddenError, RateLimitError }
export { NotFoundError, PaymentError, InsufficientFundsError, IdempotencyConflictError, InvalidTransitionError }
