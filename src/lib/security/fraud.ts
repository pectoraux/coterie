/**
 * Basic fraud-detection hooks.
 *
 * Three concerns:
 *
 * 1. **Account lockout** — `recordFailedAttempt` / `recordSuccessfulAttempt`
 *    track sign-in failures in an in-memory map (per server instance).
 *    `checkAccountLockout` locks the user (status='locked') after 5+
 *    failures in 15 minutes and fires a notification.
 *
 * 2. **Payment fraud** — `detectPaymentFraud` runs simple heuristics:
 *    flag if the amount is >10× the user's historical deposit average, or
 *    if there have been >3 deposits in the last hour. Wallet routes can
 *    use this to require admin approval for high-risk deposits.
 *
 * 3. **Meeting fraud** — `detectMeetingFraud` is a thin re-export of
 *    `meetingService.detectFraud` (GPS/BLE/duration/signature checks
 *    against the stored meeting proof).
 *
 * Server-only. No routes. No tests.
 */

import { db } from '@/lib/db'
import { notify } from '@/lib/notifications'
import { meetingService } from '@/lib/domain-engine/meeting-service'
import type { FraudDetectionResult } from '@/lib/domain-engine/meeting-service'

// ─────────────────────────────────────────────────────────────────────────────
// Account lockout — in-memory failure tracking
// ─────────────────────────────────────────────────────────────────────────────

const LOCKOUT_WINDOW_MS = 15 * 60 * 1000 // 15 minutes
const LOCKOUT_MAX_ATTEMPTS = 5

/** userId → array of failure timestamps (ms since epoch). */
const failedAttempts = new Map<string, number[]>()

function pruneEntries(entries: number[], now: number): number[] {
  const windowStart = now - LOCKOUT_WINDOW_MS
  return entries.filter((t) => t > windowStart)
}

/**
 * Record a failed sign-in attempt for `userId`. After 5 failures within
 * 15 minutes, subsequent calls to `checkAccountLockout` will lock the
 * account.
 */
export function recordFailedAttempt(userId: string): void {
  const now = Date.now()
  const entries = pruneEntries(failedAttempts.get(userId) ?? [], now)
  entries.push(now)
  failedAttempts.set(userId, entries)
}

/**
 * Clear the failure counter for `userId` (called on successful sign-in).
 */
export function recordSuccessfulAttempt(userId: string): void {
  failedAttempts.delete(userId)
}

/**
 * Inspect the failure counter. If the threshold is exceeded, set
 * `User.status='locked'` and fire a notification. Returns
 * `{ locked, reason? }`.
 *
 * This is safe to call on every sign-in attempt — it only mutates the
 * user row once (when the threshold is crossed).
 */
export async function checkAccountLockout(
  userId: string,
): Promise<{ locked: boolean; reason?: string }> {
  const now = Date.now()
  const entries = pruneEntries(failedAttempts.get(userId) ?? [], now)

  if (entries.length < LOCKOUT_MAX_ATTEMPTS) {
    return { locked: false }
  }

  // Threshold crossed — lock the account.
  try {
    const updated = await db.user.updateMany({
      where: { id: userId, status: { not: 'locked' } },
      data: { status: 'locked' },
    })
    if (updated.count > 0) {
      // Only notify on the actual transition (idempotent).
      try {
        await notify(userId, {
          type: 'account.locked',
          title: 'Account locked',
          body: 'Your account has been locked due to repeated failed sign-in attempts. Please contact support.',
          data: { userId, attempts: entries.length },
        })
      } catch {
        // best-effort — never block on notification failure
      }
    }
  } catch {
    // best-effort — never throw from the lockout check
  }

  // Clear the counter so the lockout is a one-shot transition.
  failedAttempts.delete(userId)

  return {
    locked: true,
    reason: 'Too many failed sign-in attempts. Account locked.',
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Payment fraud — simple heuristics
// ─────────────────────────────────────────────────────────────────────────────

export interface PaymentFraudAssessment {
  risk: 'low' | 'medium' | 'high'
  reasons: string[]
}

/**
 * Run simple payment-fraud heuristics for a proposed deposit/transfer of
 * `amount` tokens by `userId`.
 *
 * Flags:
 *  - amount > 10× the user's historical average completed deposit.
 *  - >3 completed deposits in the last hour.
 *
 * Returns `{ risk, reasons }`. Wallet routes can use `risk === 'high'` to
 * require admin approval before crediting.
 */
export async function detectPaymentFraud(
  userId: string,
  amount: number,
): Promise<PaymentFraudAssessment> {
  const reasons: string[] = []
  const now = new Date()
  const oneHourAgo = new Date(now.getTime() - 60 * 60 * 1000)

  // Last 20 completed deposits for the historical average.
  const deposits = await db.walletTransaction.findMany({
    where: {
      userId,
      type: 'deposit',
      status: 'completed',
    },
    orderBy: { createdAt: 'desc' },
    take: 20,
    select: { amount: true, createdAt: true },
  })

  // Frequency: deposits in the last hour.
  const recentDeposits = deposits.filter((d) => d.createdAt >= oneHourAgo)
  if (recentDeposits.length > 3) {
    reasons.push(
      `High deposit frequency: ${recentDeposits.length} deposits in the last hour`,
    )
  }

  // Amount vs historical average.
  if (deposits.length > 0) {
    const avg =
      deposits.reduce((s, d) => s + d.amount, 0) / deposits.length
    if (avg > 0 && amount > avg * 10) {
      reasons.push(
        `Amount ${amount.toFixed(2)} exceeds 10× the historical average deposit of ${avg.toFixed(2)}`,
      )
    }
  } else if (amount > 5000) {
    // No deposit history and a large first deposit — flag as medium risk.
    reasons.push(
      'Large first deposit with no prior deposit history',
    )
  }

  let risk: PaymentFraudAssessment['risk'] = 'low'
  if (reasons.length >= 2) risk = 'high'
  else if (reasons.length === 1) risk = 'medium'

  return { risk, reasons }
}

// ─────────────────────────────────────────────────────────────────────────────
// Meeting fraud — re-export from meeting-service
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Re-export of `meetingService.detectFraud`. Runs the full battery of
 * plausibility checks (GPS proximity, BLE RSSI, duration, signature,
 * duplicate-day detection) against the stored meeting proof.
 */
export async function detectMeetingFraud(
  meetingId: string,
): Promise<FraudDetectionResult> {
  return meetingService.detectFraud(meetingId)
}

// Re-export the result type for convenience.
export type { FraudDetectionResult }
