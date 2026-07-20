/**
 * Zod-based request validation for API route handlers.
 *
 * Three entry points:
 *  - `validateBody(schema, body)` — parse + validate a JSON body; throws
 *    `ValidationError` (HTTP 400) with per-field error details on failure.
 *  - `validateQuery(schema, url)` — parse URLSearchParams into a typed
 *    object using the same Zod schema; throws `ValidationError` on failure.
 *  - `parsePagination(url)` — convenience wrapper around
 *    `validateQuery(paginationSchema, url)`.
 *
 * Common reusable schemas are exported at the bottom.
 *
 * Server-only. No routes. No tests.
 */

import { z } from 'zod'
import { ValidationError } from '@/lib/api/errors'

// ─────────────────────────────────────────────────────────────────────────────
// validateBody
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Validate `body` against `schema`. Returns the parsed value on success.
 * Throws `ValidationError` (statusCode 400) with per-field error details
 * on failure.
 */
export function validateBody<T>(schema: z.ZodSchema<T>, body: unknown): T {
  const result = schema.safeParse(body)
  if (result.success) {
    return result.data
  }
  throw zodErrorToValidationError(result.error)
}

// ─────────────────────────────────────────────────────────────────────────────
// validateQuery
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Parse the query string of `url` into a plain object, then validate it
 * against `schema`. Returns the typed value on success; throws
 * `ValidationError` on failure.
 *
 * Each query param is a string (or string[] for repeated keys). Zod coercion
 * (z.coerce.number, etc.) handles the string→number conversion; this helper
 * passes the raw string values through and lets the schema coerce.
 */
export function validateQuery<T>(
  schema: z.ZodSchema<T>,
  url: string | URL,
): T {
  const searchParams =
    typeof url === 'string' ? new URL(url, 'http://localhost').searchParams : url.searchParams
  const obj: Record<string, unknown> = {}
  for (const [key, value] of searchParams.entries()) {
    if (key in obj) {
      const existing = obj[key]
      if (Array.isArray(existing)) {
        existing.push(value)
      } else {
        obj[key] = [existing, value]
      }
    } else {
      obj[key] = value
    }
  }
  const result = schema.safeParse(obj)
  if (result.success) {
    return result.data
  }
  throw zodErrorToValidationError(result.error)
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function zodErrorToValidationError(error: z.ZodError): ValidationError {
  const fieldErrors: Record<string, string[]> = {}
  for (const issue of error.issues) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_form'
    if (!fieldErrors[path]) fieldErrors[path] = []
    fieldErrors[path].push(issue.message)
  }
  const detail =
    Object.keys(fieldErrors).length > 0
      ? `Validation failed: ${Object.entries(fieldErrors)
          .map(([k, v]) => `${k} (${v.join('; ')})`)
          .join(', ')}`
      : 'Validation failed.'
  return new ValidationError(detail, fieldErrors)
}

// ─────────────────────────────────────────────────────────────────────────────
// Common schemas
// ─────────────────────────────────────────────────────────────────────────────

/** Cursor-based pagination params shared by every list endpoint. */
export const paginationSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
})

export type Pagination = z.infer<typeof paginationSchema>

/** Cuid-style id (loose validation — just non-empty string). */
export const idSchema = z.string().min(1)

/** Email address. */
export const emailSchema = z.string().email().toLowerCase().trim()

/** Password — minimum 8 characters. */
export const passwordSchema = z.string().min(8)

/** Positive monetary amount. */
export const moneySchema = z
  .number()
  .finite()
  .positive()
  .max(1_000_000)

/** Supported twin-token currencies. */
export const currencySchema = z.enum([
  'tUSD',
  'tEUR',
  'tGHS',
  'tNGN',
  'tKES',
])

// ─────────────────────────────────────────────────────────────────────────────
// parsePagination — convenience
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Parse `?cursor=...&limit=...` from a request URL. Returns
 * `{ cursor?: string, limit: number }` with `limit` clamped to 1..100 and
 * defaulting to 20.
 */
export function parsePagination(url: string | URL): Pagination {
  return validateQuery(paginationSchema, url)
}
