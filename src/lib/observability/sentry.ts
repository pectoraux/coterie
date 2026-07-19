/**
 * Sentry integration — error tracking + performance monitoring.
 *
 * Activated only when SENTRY_DSN is set. Uses @sentry/nextjs if installed
 * (the Next.js SDK auto-instruments routes, DB, etc.). Falls back to a
 * structured-log-only capture when @sentry/nextjs is not available.
 *
 * Configuration:
 *   SENTRY_DSN=https://xxx@sentry.io/123
 *   SENTRY_ENVIRONMENT=production  (or staging, development)
 *   SENTRY_TRACES_SAMPLE_RATE=0.1  (10% of transactions traced)
 */

interface SentryLike {
  captureException(err: Error | unknown, context?: Record<string, unknown>): void
  captureMessage(msg: string, level?: string): void
  setUser(user: { id: string; email?: string } | null): void
  addBreadcrumb(breadcrumb: { category: string; message: string; level?: string; data?: Record<string, unknown> }): void
}

// Lazy-loaded Sentry SDK (optional dependency — don't crash if not installed)
let sentrySdk: SentryLike | null = null
let initAttempted = false

async function loadSentry(): Promise<SentryLike | null> {
  if (initAttempted) return sentrySdk
  initAttempted = true

  if (!process.env.SENTRY_DSN) return null

  try {
    // Dynamic import — @sentry/nextjs is optional
    const Sentry = await import('@sentry/nextjs')
    if (Sentry.init) {
      Sentry.init({
        dsn: process.env.SENTRY_DSN,
        environment: process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV,
        tracesSampleRate: parseFloat(process.env.SENTRY_TRACES_SAMPLE_RATE || '0.1'),
        release: process.env.npm_package_version,
      })
    }
    sentrySdk = {
      captureException: (err, ctx) => Sentry.captureException(err, ctx),
      captureMessage: (msg, level) => Sentry.captureMessage(msg, level as any),
      setUser: (user) => Sentry.setUser(user),
      addBreadcrumb: (bc) => Sentry.addBreadcrumb(bc),
    }
    console.log('[sentry] initialized (env:', process.env.SENTRY_ENVIRONMENT || process.env.NODE_ENV + ')')
    return sentrySdk
  } catch {
    console.warn('[sentry] @sentry/nextjs not installed — using log-only fallback. Install with: bun add @sentry/nextjs')
    // Fallback: structured log
    sentrySdk = {
      captureException: (err, ctx) => {
        console.error(JSON.stringify({
          level: 'error',
          source: 'sentry-fallback',
          error: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : String(err),
          context: ctx,
          timestamp: new Date().toISOString(),
        }))
      },
      captureMessage: (msg, level) => {
        console.warn(JSON.stringify({ level: level || 'info', source: 'sentry-fallback', message: msg, timestamp: new Date().toISOString() }))
      },
      setUser: () => {},
      addBreadcrumb: () => {},
    }
    return sentrySdk
  }
}

/** Capture an exception (lazy-loads Sentry on first call). */
export async function captureException(err: Error | unknown, context?: Record<string, unknown>): Promise<void> {
  const sdk = await loadSentry()
  if (sdk) sdk.captureException(err, context)
}

/** Capture a message. */
export async function captureMessage(msg: string, level: string = 'info'): Promise<void> {
  const sdk = await loadSentry()
  if (sdk) sdk.captureMessage(msg, level)
}

/** Set the current user for error attribution. */
export async function setSentryUser(user: { id: string; email?: string } | null): Promise<void> {
  const sdk = await loadSentry()
  if (sdk) sdk.setUser(user)
}

/** Add a breadcrumb for tracing. */
export async function addBreadcrumb(category: string, message: string, data?: Record<string, unknown>): Promise<void> {
  const sdk = await loadSentry()
  if (sdk) sdk.addBreadcrumb({ category, message, level: 'info', data })
}
