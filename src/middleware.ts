/**
 * Next.js edge middleware — security headers + CSRF + auth rate limiting.
 *
 * Runs on every matched request (see `config.matcher` below — static
 * assets, favicons, icons, manifest, and robots are excluded).
 *
 * Responsibilities:
 *  1. Stamp security headers on every response:
 *       X-Content-Type-Options: nosniff
 *       X-Frame-Options: DENY
 *       Referrer-Policy: strict-origin-when-cross-origin
 *       Permissions-Policy: geolocation=(self), camera=(), microphone=()
 *       Content-Security-Policy (default-src 'self'; …; frame-ancestors 'none')
 *       X-Permitted-Cross-Domain-Policies: none
 *       Cross-Origin-Opener-Policy: same-origin
 *       Cross-Origin-Resource-Policy: same-origin
 *       Strict-Transport-Security (prod only)
 *
 *  2. CSRF guard: for non-GET/HEAD requests to `/api/*` (except
 *     `/api/auth/*`), require the Origin header to match the Host header.
 *     Returns 403 problem+json on mismatch. Requests with no Origin
 *     (non-browser clients) are allowed through — they aren't CSRF vectors.
 *
 *  3. Rate-limit `POST /api/auth/callback/credentials` to 10/min per IP
 *     using an edge-compatible in-memory sliding-window limiter.
 *
 * This file MUST stay edge-compatible (no Node built-ins, no Prisma, no
 * `@/lib/db`). It runs in the Edge Runtime by default.
 */

import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'

// ─────────────────────────────────────────────────────────────────────────────
// Edge-compatible in-memory rate limiter for the credentials callback
// ─────────────────────────────────────────────────────────────────────────────

const AUTH_CB_WINDOW_MS = 60_000
const AUTH_CB_MAX = 10
const authCbBuckets = new Map<string, number[]>()

function rateLimitAuthCallback(
  ip: string,
): { allowed: boolean; retryAfter: number } {
  const now = Date.now()
  const windowStart = now - AUTH_CB_WINDOW_MS
  const entries = (authCbBuckets.get(ip) ?? []).filter((t) => t > windowStart)

  if (entries.length >= AUTH_CB_MAX) {
    const oldest = entries.length > 0 ? Math.min(...entries) : now
    const retryAfter = Math.max(
      1,
      Math.ceil((oldest + AUTH_CB_WINDOW_MS - now) / 1000),
    )
    return { allowed: false, retryAfter }
  }

  entries.push(now)
  authCbBuckets.set(ip, entries)
  return { allowed: true, retryAfter: 0 }
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

function getClientIp(req: NextRequest): string {
  const xff = req.headers.get('x-forwarded-for')
  if (xff) {
    const first = xff.split(',')[0]
    if (first) return first.trim()
  }
  return req.headers.get('x-real-ip') || ''
}

const SECURITY_HEADERS: Record<string, string> = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'geolocation=(self), camera=(), microphone=()',
  // Content-Security-Policy — mitigates XSS, clickjacking, data exfiltration.
  // 'unsafe-inline' + 'unsafe-eval' are required for Next.js inline hydration
  // scripts + dev tooling; a future nonce-based CSP will allow dropping them.
  'Content-Security-Policy': [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: https: blob:",
    "font-src 'self' data:",
    "connect-src 'self' https: ws: wss:",
    "media-src 'self' https: blob:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
  // Reject Adobe Flash / PDF cross-domain policy files.
  'X-Permitted-Cross-Domain-Policies': 'none',
  // Isolate the browsing context group — prevents other tabs from
  // script-reaching into this document (window references, postMessage).
  'Cross-Origin-Opener-Policy': 'same-origin',
  // Restrict who can embed this origin's resources via <img>/<script>/etc.
  // `same-origin` blocks cross-origin fetches without CORS.
  'Cross-Origin-Resource-Policy': 'same-origin',
}

function applySecurityHeaders(res: NextResponse): void {
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    res.headers.set(key, value)
  }
  if (process.env.NODE_ENV === 'production') {
    res.headers.set(
      'Strict-Transport-Security',
      'max-age=63072000; includeSubDomains; preload',
    )
  }
}

function forbidden(detail: string): NextResponse {
  const body = JSON.stringify({
    type: 'about:blank',
    title: 'Forbidden',
    status: 403,
    detail,
  })
  const res = new NextResponse(body, {
    status: 403,
    headers: { 'Content-Type': 'application/problem+json' },
  })
  applySecurityHeaders(res)
  return res
}

function tooManyRequests(detail: string, retryAfter: number): NextResponse {
  const body = JSON.stringify({
    type: 'about:blank',
    title: 'Too Many Requests',
    status: 429,
    detail,
    retryAfter,
  })
  const res = new NextResponse(body, {
    status: 429,
    headers: {
      'Content-Type': 'application/problem+json',
      'Retry-After': String(retryAfter),
    },
  })
  applySecurityHeaders(res)
  return res
}

// ─────────────────────────────────────────────────────────────────────────────
// middleware
// ─────────────────────────────────────────────────────────────────────────────

export function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl
  const method = req.method.toUpperCase()

  // 1. Rate-limit the credentials callback.
  if (pathname === '/api/auth/callback/credentials' && method === 'POST') {
    const ip = getClientIp(req) || 'unknown'
    const { allowed, retryAfter } = rateLimitAuthCallback(ip)
    if (!allowed) {
      return tooManyRequests(
        'Too many sign-in attempts. Please try again later.',
        retryAfter,
      )
    }
  }

  // 2. CSRF guard for non-GET/HEAD requests to /api/* (except /api/auth/*
  //    and /api/webhooks/* — webhooks are server-to-server callers with no
  //    Origin header and no session cookie; they carry their own signature
  //    verification in the route handler).
  if (
    (method !== 'GET' && method !== 'HEAD' && method !== 'OPTIONS') &&
    pathname.startsWith('/api/') &&
    !pathname.startsWith('/api/auth/') &&
    !pathname.startsWith('/api/webhooks/')
  ) {
    const origin = req.headers.get('origin')
    const host = req.headers.get('host')
    if (origin && host) {
      let originHost: string
      try {
        originHost = new URL(origin).host
      } catch {
        return forbidden('Invalid Origin header.')
      }
      if (originHost !== host) {
        return forbidden('CSRF check failed: origin mismatch.')
      }
    }
    // If Origin is absent (non-browser client), allow — not a CSRF vector.
  }

  // 3. Continue with security headers.
  const res = NextResponse.next()
  applySecurityHeaders(res)
  return res
}

// ─────────────────────────────────────────────────────────────────────────────
// Matcher — exclude static assets, favicons, icons, manifest, robots.
// ─────────────────────────────────────────────────────────────────────────────

export const config = {
  matcher: [
    // Exclude static assets, NextAuth callbacks (the middleware must not
    // interfere with Set-Cookie headers on auth responses), and webhooks.
    '/((?!_next/static|_next/image|favicon|icon-|manifest|robots|api/auth|api/webhooks).*)',
  ],
}
