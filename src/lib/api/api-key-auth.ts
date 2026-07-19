/**
 * API key authentication middleware for the public Developer API (L7 — API
 * Marketplace).
 *
 * Reads `Authorization: Bearer <key>` from the request, hashes the key,
 * looks it up in the `ApiKey` table, checks the developer is `approved`,
 * checks the requested scopes are a subset of the key's scopes, applies a
 * per-key sliding-window rate limit, and (best-effort) logs the request to
 * `UsageMetric`.
 *
 * Returns the developer + API-key info on success; throws an `ApiKeyAuthError`
 * with the appropriate HTTP status on failure:
 *
 *   401 — missing or invalid key (no row matches the hash).
 *   403 — key valid but developer suspended / key lacks required scopes.
 *   429 — rate limit exceeded.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { sha256 } from '@/lib/crypto'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export interface AuthenticatedApiKey {
  apiKeyId: string
  keyPrefix: string
  developerId: string
  developerName: string
  developerEmail: string
  userId: string // the underlying Coterie user — used as the actor for wallet ops
  scopes: string[]
  rateLimitPerMin: number
}

export class ApiKeyAuthError extends Error {
  statusCode: number
  code: string
  details?: Record<string, unknown>
  constructor(
    statusCode: number,
    code: string,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message)
    this.name = 'ApiKeyAuthError'
    this.statusCode = statusCode
    this.code = code
    this.details = details
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// In-memory sliding-window rate limiter (per API key).
//
// Production deployments should swap this for a Redis-backed limiter
// (`@/lib/redis/rate-limiter`). The in-memory limiter is correct per-process
// but under-counts when multiple API gateway replicas serve traffic.
// ─────────────────────────────────────────────────────────────────────────────

const rateBuckets = new Map<string, number[]>()
const RATE_WINDOW_MS = 60_000

function checkRateLimit(apiKeyId: string, limit: number): {
  allowed: boolean
  retryAfterSec: number
  remaining: number
} {
  const now = Date.now()
  const windowStart = now - RATE_WINDOW_MS
  const entries = (rateBuckets.get(apiKeyId) ?? []).filter((t) => t > windowStart)
  if (entries.length >= limit) {
    const oldest = entries.length > 0 ? Math.min(...entries) : now
    const retryAfterSec = Math.max(1, Math.ceil((oldest + RATE_WINDOW_MS - now) / 1000))
    return { allowed: false, retryAfterSec, remaining: 0 }
  }
  entries.push(now)
  rateBuckets.set(apiKeyId, entries)
  return { allowed: true, retryAfterSec: 0, remaining: Math.max(0, limit - entries.length) }
}

/** Test-only: clear the rate-limit buckets. */
export function __clearApiKeyRateLimits(): void {
  rateBuckets.clear()
}

// ─────────────────────────────────────────────────────────────────────────────
// parseBearerKey — extract the raw key from the Authorization header.
// ─────────────────────────────────────────────────────────────────────────────

export function parseBearerKey(req: Request): string | null {
  const auth = req.headers.get('authorization') || req.headers.get('Authorization')
  if (!auth) return null
  const m = /^Bearer\s+(.+)$/i.exec(auth.trim())
  return m ? m[1]!.trim() : null
}

// ─────────────────────────────────────────────────────────────────────────────
// requireApiKey — the main entry point used by every /api/v1/* route.
//
// Returns the authenticated developer + API-key info on success. Throws
// `ApiKeyAuthError` on failure (caller should convert to a JSON response).
// ─────────────────────────────────────────────────────────────────────────────

export async function requireApiKey(
  req: Request,
  requiredScopes: string[] = [],
): Promise<AuthenticatedApiKey> {
  const rawKey = parseBearerKey(req)
  if (!rawKey) {
    throw new ApiKeyAuthError(401, 'MISSING_API_KEY', 'Missing Authorization: Bearer <key> header.')
  }
  if (rawKey.length < 16) {
    throw new ApiKeyAuthError(401, 'INVALID_API_KEY', 'API key is too short.')
  }

  const keyHash = sha256(rawKey)
  const apiKey = await db.apiKey.findUnique({
    where: { keyHash },
    include: { developer: true },
  })
  if (!apiKey) {
    throw new ApiKeyAuthError(401, 'INVALID_API_KEY', 'API key not recognised.')
  }
  if (apiKey.revokedAt) {
    throw new ApiKeyAuthError(403, 'KEY_REVOKED', 'API key has been revoked.')
  }
  if (apiKey.expiresAt && apiKey.expiresAt.getTime() < Date.now()) {
    throw new ApiKeyAuthError(403, 'KEY_EXPIRED', 'API key has expired.')
  }
  if (!apiKey.developer) {
    // Pre-existing legacy keys without a developer relation are not allowed
    // to access the public Developer API.
    throw new ApiKeyAuthError(403, 'NO_DEVELOPER', 'API key is not associated with a developer account.')
  }
  if (apiKey.developer.status === 'pending') {
    throw new ApiKeyAuthError(403, 'DEVELOPER_PENDING', 'Developer registration is pending approval.')
  }
  if (apiKey.developer.status === 'rejected') {
    throw new ApiKeyAuthError(403, 'DEVELOPER_REJECTED', 'Developer registration was rejected.')
  }
  if (apiKey.developer.status === 'suspended') {
    throw new ApiKeyAuthError(403, 'DEVELOPER_SUSPENDED', 'Developer account is suspended.')
  }
  if (apiKey.developer.status !== 'approved') {
    throw new ApiKeyAuthError(403, 'DEVELOPER_NOT_APPROVED', `Developer status: ${apiKey.developer.status}.`)
  }

  // Scope check — the key must hold EVERY required scope.
  const keyScopes = parseScopes(apiKey.scopes)
  if (requiredScopes.length > 0) {
    const missing = requiredScopes.filter((s) => !keyScopes.includes(s))
    if (missing.length > 0) {
      throw new ApiKeyAuthError(
        403,
        'INSUFFICIENT_SCOPES',
        `API key lacks required scopes: ${missing.join(', ')}.`,
        { required: requiredScopes, present: keyScopes, missing },
      )
    }
  }

  // Rate limit.
  const limit = Math.max(1, apiKey.rateLimitPerMin || 60)
  const rl = checkRateLimit(apiKey.id, limit)
  if (!rl.allowed) {
    throw new ApiKeyAuthError(
      429,
      'RATE_LIMIT_EXCEEDED',
      `Rate limit exceeded. Retry after ${rl.retryAfterSec}s.`,
      { retryAfter: rl.retryAfterSec, limit },
    )
  }

  // Best-effort: update lastUsedAt. Never block on this.
  db.apiKey
    .update({
      where: { id: apiKey.id },
      data: { lastUsedAt: new Date() },
    })
    .catch(() => {
      /* best-effort */
    })

  return {
    apiKeyId: apiKey.id,
    keyPrefix: apiKey.keyPrefix || rawKey.slice(0, 8),
    developerId: apiKey.developer.id,
    developerName: apiKey.developer.name,
    developerEmail: apiKey.developer.email,
    userId: apiKey.developer.userId,
    scopes: keyScopes,
    rateLimitPerMin: limit,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// logApiUsage — write a UsageMetric row. Best-effort.
//
// Called by the route handler AFTER the response status is known. The
// `responseTimeMs` is the wall-clock duration between request start and
// response.
// ─────────────────────────────────────────────────────────────────────────────

export interface LogApiUsageInput {
  developerId: string
  apiKeyId: string
  endpoint: string
  method: string
  statusCode: number
  responseTimeMs: number
}

export async function logApiUsage(input: LogApiUsageInput): Promise<void> {
  try {
    await db.usageMetric.create({
      data: {
        developerId: input.developerId,
        apiKeyId: input.apiKeyId,
        endpoint: input.endpoint,
        method: input.method,
        statusCode: input.statusCode,
        responseTimeMs: input.responseTimeMs,
      },
    })
  } catch (err) {
    console.error('[logApiUsage] failed:', err)
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// helper: convert a Next.js Request to a JSON error response for the
// ApiKeyAuthError class. Mirrors the problem+json shape used elsewhere.
// ─────────────────────────────────────────────────────────────────────────────

export function apiKeyErrorToResponse(
  err: ApiKeyAuthError,
  requestId: string,
): Response {
  const body: Record<string, unknown> = {
    type: 'about:blank',
    title: err.statusCode === 401 ? 'Unauthorized' : err.statusCode === 403 ? 'Forbidden' : 'Too Many Requests',
    status: err.statusCode,
    detail: err.message,
    code: err.code,
    requestId,
    ...(err.details ?? {}),
  }
  const headers: Record<string, string> = {
    'Content-Type': 'application/problem+json',
  }
  if (err.statusCode === 429 && err.details?.retryAfter) {
    headers['Retry-After'] = String(err.details.retryAfter)
  }
  return new Response(JSON.stringify(body), { status: err.statusCode, headers })
}

// ─────────────────────────────────────────────────────────────────────────────
// helpers
// ─────────────────────────────────────────────────────────────────────────────

function parseScopes(raw: string): string[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    if (Array.isArray(parsed)) {
      return parsed.filter((s): s is string => typeof s === 'string')
    }
  } catch {
    /* fall through */
  }
  // Tolerate comma- or space-separated scope strings.
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean)
}

// ─────────────────────────────────────────────────────────────────────────────
// withApiKey — convenience wrapper that runs auth + usage logging around a
// route handler.
// ─────────────────────────────────────────────────────────────────────────────

export type ApiKeyHandler = (auth: AuthenticatedApiKey, req: Request) => Promise<Response>

export function withApiKey(requiredScopes: string[], handler: ApiKeyHandler): (req: Request) => Promise<Response> {
  return async (req: Request): Promise<Response> => {
    const startedAt = Date.now()
    const url = new URL(req.url, 'http://localhost')
    const endpoint = url.pathname
    const method = req.method.toUpperCase()
    let auth: AuthenticatedApiKey
    try {
      auth = await requireApiKey(req, requiredScopes)
    } catch (err) {
      if (err instanceof ApiKeyAuthError) {
        // We don't have the developer / API-key id here, so log without it.
        const response = apiKeyErrorToResponse(err, `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`)
        return response
      }
      throw err
    }
    let response: Response
    try {
      response = await handler(auth, req)
    } catch (err) {
      console.error(`[withApiKey] ${method} ${endpoint} error:`, err)
      response = new Response(
        JSON.stringify({
          type: 'about:blank',
          title: 'Internal Server Error',
          status: 500,
          detail: err instanceof Error ? err.message : 'Unexpected error',
        }),
        { status: 500, headers: { 'Content-Type': 'application/problem+json' } },
      )
    }
    const responseTimeMs = Date.now() - startedAt
    await logApiUsage({
      developerId: auth.developerId,
      apiKeyId: auth.apiKeyId,
      endpoint,
      method,
      statusCode: response.status,
      responseTimeMs,
    })
    return response
  }
}
