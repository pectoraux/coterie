/**
 * Virus scanning for uploaded media.
 *
 * Provides a `VirusScanner` interface + a `ClamAVScanner` implementation
 * that connects to a ClamAV daemon over TCP. When `CLAMAV_HOST` is not
 * set, `scanOnUpload` is a pass-through (`{ clean: true }`) — so the
 * media upload route can call it unconditionally without breaking dev.
 *
 * Detection flow:
 *   1. Media upload route calls `scanOnUpload(buffer, filename, userId)`.
 *   2. If a scanner is configured, the buffer is sent to ClamAV via
 *      the INSTREAM protocol (clamd `zINSTREAM`).
 *   3. If ClamAV returns a non-clean verdict:
 *        - the upload is rejected (returns `clean: false`),
 *        - an audit log row is written (`media.virus_detected`),
 *        - an admin notification is enqueued (via the worker).
 *   4. If the scanner is unreachable, the upload is REJECTED by default
 *      (fail-closed) — set `VIRUS_SCAN_FAIL_OPEN=true` to allow through.
 *
 * ClamAV setup (Docker):
 *
 *   # docker-compose.yml — see the `clamav` service in the dev stack.
 *   # The daemon listens on 3310 by default; the freshclam mirror
 *   # updates signatures hourly.
 *
 * Server-only.
 */

import { Socket } from 'node:socket'
import { auditLog } from '@/lib/audit'
import { logger } from '@/lib/observability/logger'

export interface ScanResult {
  /** True if no threat was detected (or the scanner is disabled). */
  clean: boolean
  /** The threat name if `clean: false` (e.g. `Eicar-Test-Signature`). */
  threat?: string
  /** Scanner backend used (`'clamav' | 'passthrough'`). */
  scanner: 'clamav' | 'passthrough'
  /** Duration of the scan in milliseconds. */
  durationMs: number
}

export interface VirusScanner {
  /** Provider name — `'clamav' | 'passthrough'`. */
  readonly name: string
  /** Scan a buffer. Returns `{ clean: true }` if no threat detected. */
  scan(buffer: Buffer, filename: string): Promise<ScanResult>
}

// ─────────────────────────────────────────────────────────────────────────────
// ClamAVScanner — connects to clamd via TCP INSTREAM
// ─────────────────────────────────────────────────────────────────────────────

const CLAMAV_HOST = process.env.CLAMAV_HOST || ''
const CLAMAV_PORT = Number(process.env.CLAMAV_PORT || 3310)
const CLAMAV_TIMEOUT_MS = Number(process.env.CLAMAV_TIMEOUT_MS || 30_000)

export class ClamAVScanner implements VirusScanner {
  readonly name = 'clamav'

  async scan(buffer: Buffer, filename: string): Promise<ScanResult> {
    const start = Date.now()
    return new Promise((resolve) => {
      const socket = new Socket()
      let response = ''
      const cleanup = () => {
        socket.removeAllListeners()
        socket.destroy()
      }
      const timeout = setTimeout(() => {
        cleanup()
        resolve({
          clean: false,
          threat: 'timeout',
          scanner: 'clamav',
          durationMs: Date.now() - start,
        })
      }, CLAMAV_TIMEOUT_MS)

      socket.connect(CLAMAV_PORT, CLAMAV_HOST, () => {
        // INSTREAM protocol: send `zINSTREAM\0` then chunks of
        // <4-byte BE length><payload>. A zero-length chunk signals EOF.
        const header = Buffer.from('zINSTREAM\0', 'ascii')
        const chunkHeader = Buffer.alloc(4)
        chunkHeader.writeUInt32BE(buffer.length, 0)
        const terminator = Buffer.alloc(4) // zero-length chunk = EOF
        socket.write(Buffer.concat([header, chunkHeader, buffer, terminator]))
      })

      socket.on('data', (data: Buffer) => {
        response += data.toString('utf8')
      })

      socket.on('end', () => {
        clearTimeout(timeout)
        cleanup()
        const trimmed = response.trim()
        // clamd response format: "stream: OK" or "stream: <VIRUS> FOUND"
        // or "stream: <ERROR-MESSAGE> ERROR".
        const clean = /OK$/.test(trimmed)
        const threatMatch = trimmed.match(/^stream: (.+) FOUND$/)
        const errorMatch = trimmed.match(/^stream: (.+) ERROR$/)
        resolve({
          clean,
          threat: threatMatch?.[1] ?? (errorMatch ? `error: ${errorMatch[1]}` : undefined),
          scanner: 'clamav',
          durationMs: Date.now() - start,
        })
      })

      socket.on('error', (err: Error) => {
        clearTimeout(timeout)
        cleanup()
        logger.warn('[virus-scan] clamd connection error', { err: err.message })
        resolve({
          clean: false,
          threat: `connection-error: ${err.message}`,
          scanner: 'clamav',
          durationMs: Date.now() - start,
        })
      })
    })
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// PassthroughScanner — used when CLAMAV_HOST is not set (dev / self-hosted)
// ─────────────────────────────────────────────────────────────────────────────

export class PassthroughScanner implements VirusScanner {
  readonly name = 'passthrough'
  async scan(_buffer: Buffer, _filename: string): Promise<ScanResult> {
    return {
      clean: true,
      scanner: 'passthrough',
      durationMs: 0,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Singleton resolution
// ─────────────────────────────────────────────────────────────────────────────

let cached: VirusScanner | null = null

export function getVirusScanner(): VirusScanner {
  if (cached) return cached
  cached = CLAMAV_HOST ? new ClamAVScanner() : new PassthroughScanner()
  return cached
}

/** Test-only escape hatch. */
export function resetVirusScannerCache(): void {
  cached = null
}

// ─────────────────────────────────────────────────────────────────────────────
// scanOnUpload — the entry point called by /api/media/upload
// ─────────────────────────────────────────────────────────────────────────────

export interface ScanOnUploadOptions {
  /** User who initiated the upload (for audit + notification). */
  userId?: string
  /** Request ID (for trace correlation). */
  requestId?: string
  /**
   * If true, scanner failures (timeout, connection error) are treated
   * as `clean: true`. Defaults to `false` (fail-closed).
   *
   * Set via `VIRUS_SCAN_FAIL_OPEN=true` env var, or per-call here.
   */
  failOpen?: boolean
}

export interface ScanOnUploadResult extends ScanResult {
  /** True if the upload should be rejected (virus detected OR fail-closed). */
  reject: boolean
  /** Reason for rejection, suitable for the HTTP error response. */
  reason?: string
}

/**
 * Scan a buffer that was just uploaded. Returns a verdict + whether
 * the upload should be rejected.
 *
 * On detection:
 *  - Audit log: `media.virus_detected`, outcome `failure`.
 *  - Admin notification: enqueued via the worker (best-effort).
 *
 * Never throws — scanner errors are returned as `threat: '...'` with
 * `clean: false`. The caller decides whether to fail-open or fail-closed.
 */
export async function scanOnUpload(
  buffer: Buffer,
  filename: string,
  opts: ScanOnUploadOptions = {},
): Promise<ScanOnUploadResult> {
  const scanner = getVirusScanner()
  const failOpen =
    opts.failOpen ?? process.env.VIRUS_SCAN_FAIL_OPEN === 'true'

  const result = await scanner.scan(buffer, filename)

  if (result.clean) {
    return { ...result, reject: false }
  }

  // Scanner returned `clean: false` — either a real detection OR a
  // scanner error (timeout / connection error). For scanner errors,
  // respect `failOpen`; for real detections, always reject.
  const isScannerError =
    result.threat?.startsWith('connection-error:') ||
    result.threat === 'timeout'

  if (isScannerError && failOpen) {
    logger.warn(
      '[virus-scan] scanner error — fail-open enabled, accepting upload',
      { threat: result.threat, filename },
    )
    return { ...result, reject: false, reason: 'scanner-error-fail-open' }
  }

  // Real detection (or fail-closed scanner error) — reject + audit.
  await auditLog({
    action: 'media.virus_detected',
    entityType: 'MediaUpload',
    entityId: filename,
    actorId: opts.userId ?? null,
    requestId: opts.requestId ?? null,
    outcome: 'failure',
    reason: result.threat ?? 'unknown',
    after: {
      filename,
      scanner: result.scanner,
      durationMs: result.durationMs,
      size: buffer.byteLength,
    },
  }).catch(() => {
    /* swallow — audit failures must never block rejection */
  })

  // Enqueue an admin notification (best-effort). We create a Notification
  // row addressed to the first ADMIN we can find, then schedule a
  // `notification.send` job to dispatch it. Failure here is swallowed
  // — the audit log above is the authoritative record.
  try {
    const { db } = await import('@/lib/db')
    const admin = await db.user.findFirst({
      where: { role: { in: ['ADMIN', 'SUPER_ADMIN'] }, status: 'active' },
      select: { id: true },
    })
    if (admin) {
      const notif = await db.notification.create({
        data: {
          userId: admin.id,
          channel: 'in_app',
          type: 'virus_detected',
          title: 'Virus detected in upload',
          body: `File "${filename}" was rejected: ${result.threat ?? 'unknown threat'}`,
          data: JSON.stringify({ filename, scanner: result.scanner, userId: opts.userId }),
          state: 'pending',
        },
      })
      const { getQueue } = await import('@/lib/workers/factory')
      const queue = getQueue()
      await queue.enqueue(
        'notification.send',
        { notificationId: notif.id },
        { priority: 1 },
      )
    }
  } catch {
    /* best-effort — audit log is authoritative */
  }

  return {
    ...result,
    reject: true,
    reason: result.threat
      ? `Upload rejected: ${result.threat}`
      : 'Upload rejected: scan failed',
  }
}
