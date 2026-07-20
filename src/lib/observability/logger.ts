/**
 * Zero-dependency structured logger.
 *
 * Outputs JSON to stdout: `{ ts, level, message, ...meta, requestId?, userId? }`.
 * Respects `LOG_LEVEL` env (`debug|info|warn|error`, default `info`).
 * In dev (`NODE_ENV=development`), pretty-prints for readability.
 *
 * Async-safe — never throws on serialization failures (falls back to a
 * minimal message). All write calls are synchronous `process.stdout.write`
 * which is itself non-blocking for pipes.
 *
 * `logger.withContext({ requestId, userId })` returns a child logger that
 * stamps every entry with the supplied context — used by `requestLogger`.
 *
 * Server-only (uses `process.stdout` directly).
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

const LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
}

function currentPriority(): number {
  const env = (process.env.LOG_LEVEL || 'info').toLowerCase() as LogLevel
  return LEVEL_PRIORITY[env] ?? LEVEL_PRIORITY.info
}

const IS_DEV = process.env.NODE_ENV === 'development'

interface LogContext {
  requestId?: string
  userId?: string
  correlationId?: string
}

interface LogMeta {
  [key: string]: unknown
}

function safeStringify(value: unknown): string {
  try {
    return JSON.stringify(value)
  } catch {
    return JSON.stringify({ __unserializable: true, type: typeof value })
  }
}

function formatPretty(level: LogLevel, message: string, meta: LogMeta): string {
  const ts = new Date().toISOString()
  const levelTag = level.toUpperCase().padEnd(5)
  const base = `${ts} ${levelTag} ${message}`
  const metaStr = Object.keys(meta).length > 0 ? ' ' + safeStringify(meta) : ''
  return base + metaStr + '\n'
}

function formatJson(
  level: LogLevel,
  message: string,
  meta: LogMeta,
  context: LogContext,
): string {
  const entry: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    message,
    ...meta,
  }
  if (context.requestId) entry.requestId = context.requestId
  if (context.userId) entry.userId = context.userId
  if (context.correlationId) entry.correlationId = context.correlationId
  return safeStringify(entry) + '\n'
}

class Logger {
  private context: LogContext = {}

  constructor(context: LogContext = {}) {
    this.context = context
  }

  /** Returns a child logger that stamps every entry with the given context. */
  withContext(context: LogContext): Logger {
    return new Logger({ ...this.context, ...context })
  }

  /** Update this logger's context in-place (chainable). */
  setContext(context: LogContext): this {
    this.context = { ...this.context, ...context }
    return this
  }

  debug(message: string, meta: LogMeta = {}): void {
    this.write('debug', message, meta)
  }

  info(message: string, meta: LogMeta = {}): void {
    this.write('info', message, meta)
  }

  warn(message: string, meta: LogMeta = {}): void {
    this.write('warn', message, meta)
  }

  error(message: string, meta: LogMeta = {}): void {
    this.write('error', message, meta)
  }

  private write(level: LogLevel, message: string, meta: LogMeta): void {
    if (LEVEL_PRIORITY[level] < currentPriority()) return
    const line = IS_DEV
      ? formatPretty(level, message, meta)
      : formatJson(level, message, meta, this.context)
    try {
      process.stdout.write(line)
    } catch {
      // If stdout is broken (e.g. during shutdown), fall back to console.
      console.log(line.trimEnd())
    }
  }
}

export const logger = new Logger()

// ─────────────────────────────────────────────────────────────────────────────
// requestLogger — wraps a handler and logs method/path/status/durationMs.
// Use inside `withMiddleware` or as a standalone wrapper.
// ─────────────────────────────────────────────────────────────────────────────

export interface RequestLogContext extends LogContext {
  method: string
  path: string
  status: number
  durationMs: number
}

export function logRequest(ctx: RequestLogContext): void {
  const level: LogLevel = ctx.status >= 500 ? 'error' : ctx.status >= 400 ? 'warn' : 'info'
  const child = logger.withContext({
    requestId: ctx.requestId,
    userId: ctx.userId,
    correlationId: ctx.correlationId,
  })
  const msg = `${ctx.method} ${ctx.path} ${ctx.status} ${ctx.durationMs}ms`
  switch (level) {
    case 'error':
      child.error(msg, {
        method: ctx.method,
        path: ctx.path,
        status: ctx.status,
        durationMs: ctx.durationMs,
      })
      break
    case 'warn':
      child.warn(msg, {
        method: ctx.method,
        path: ctx.path,
        status: ctx.status,
        durationMs: ctx.durationMs,
      })
      break
    default:
      child.info(msg, {
        method: ctx.method,
        path: ctx.path,
        status: ctx.status,
        durationMs: ctx.durationMs,
      })
  }
}
