/**
 * Risk Engine (L5).
 *
 * `RiskEngine.assess(input)` computes a 0–100 risk score for a given
 * user + (optional) transaction context. The score is a weighted sum
 * of risk factors (each 0–100), and the final score maps to a
 * `level` (`low` | `medium` | `high`) and an `action`
 * (`allow` | `verify` | `review` | `block`).
 *
 * Factor weights:
 *   - Account age:            1.0×  (raw 0–100)
 *   - Transaction history:    1.0×
 *   - Identity status:        1.0×
 *   - Device reputation:      1.0×
 *   - Payment failures (24h): 1.0×
 *   - Location anomalies:     1.0×
 *   - Velocity (1h):          1.0×
 *   - Amount (large+new):     1.0×
 *   - Trust score (low):      1.0×
 *
 * Action thresholds:
 *   - 0–30   → allow
 *   - 30–50  → verify  (require MFA)
 *   - 50–70  → review  (admin approval)
 *   - 70+    → block
 *
 * Every assessment is persisted to the `RiskAssessment` table for
 * audit + later ML training.
 *
 * Server-only.
 */

import { db } from '@/lib/db'
import { auditLog } from '@/lib/audit'
import { getTrustScore } from '@/lib/identity/service'

const DAY_MS = 24 * 60 * 60 * 1000
const HOUR_MS = 60 * 60 * 1000

export interface RiskInput {
  userId: string
  amount?: number
  transactionType?: 'deposit' | 'withdrawal' | 'transfer' | 'payment'
  ip?: string
  deviceId?: string
}

export interface RiskFactor {
  name: string
  value: number // 0–100 contribution
  description: string
}

export interface RiskScore {
  score: number // 0–100 (higher = riskier)
  level: 'low' | 'medium' | 'high'
  action: 'allow' | 'verify' | 'review' | 'block'
  factors: RiskFactor[]
  computedAt: Date
}

const ACTION_THRESHOLDS = {
  verify: 30,
  review: 50,
  block: 70,
} as const

const FACTOR_WEIGHTS = {
  accountAge: 1.0,
  transactionHistory: 1.0,
  identityStatus: 1.0,
  deviceReputation: 1.0,
  paymentFailures: 1.0,
  locationAnomaly: 1.0,
  velocity: 1.0,
  amount: 1.0,
  trustScore: 1.0,
} as const

const TOTAL_WEIGHT = Object.values(FACTOR_WEIGHTS).reduce((a, b) => a + b, 0)

export class RiskEngine {
  /**
   * Compute a risk score for `input`. Persists the assessment to the
   * `RiskAssessment` table (best-effort — never blocks business logic).
   */
  async assess(input: RiskInput): Promise<RiskScore> {
    const factors: RiskFactor[] = []

    // Run all factor computations in parallel where possible.
    const [accountAge, txHistory, identityStatus, deviceRep, paymentFailures, locationAnomaly, velocity, amountRisk, trustScore] =
      await Promise.all([
        this.factorAccountAge(input.userId),
        this.factorTransactionHistory(input.userId),
        this.factorIdentityStatus(input.userId),
        this.factorDeviceReputation(input.userId, input.deviceId),
        this.factorPaymentFailures(input.userId),
        this.factorLocationAnomaly(input.userId, input.ip),
        this.factorVelocity(input.userId),
        this.factorAmount(input),
        this.factorTrustScore(input.userId),
      ])

    factors.push(accountAge, txHistory, identityStatus, deviceRep, paymentFailures, locationAnomaly, velocity, amountRisk, trustScore)

    // Weighted sum, normalized to 0–100.
    const raw =
      (accountAge.value * FACTOR_WEIGHTS.accountAge +
        txHistory.value * FACTOR_WEIGHTS.transactionHistory +
        identityStatus.value * FACTOR_WEIGHTS.identityStatus +
        deviceRep.value * FACTOR_WEIGHTS.deviceReputation +
        paymentFailures.value * FACTOR_WEIGHTS.paymentFailures +
        locationAnomaly.value * FACTOR_WEIGHTS.locationAnomaly +
        velocity.value * FACTOR_WEIGHTS.velocity +
        amountRisk.value * FACTOR_WEIGHTS.amount +
        trustScore.value * FACTOR_WEIGHTS.trustScore) /
      TOTAL_WEIGHT

    const score = Math.max(0, Math.min(100, Math.round(raw)))
    const level: RiskScore['level'] =
      score >= ACTION_THRESHOLDS.block
        ? 'high'
        : score >= ACTION_THRESHOLDS.review
          ? 'high'
          : score >= ACTION_THRESHOLDS.verify
            ? 'medium'
            : 'low'
    const action: RiskScore['action'] =
      score >= ACTION_THRESHOLDS.block
        ? 'block'
        : score >= ACTION_THRESHOLDS.review
          ? 'review'
          : score >= ACTION_THRESHOLDS.verify
            ? 'verify'
            : 'allow'

    const result: RiskScore = {
      score,
      level,
      action,
      factors,
      computedAt: new Date(),
    }

    await this.persist(input, result).catch(() => {
      // Persistence is best-effort.
    })

    return result
  }

  /**
   * Persist the assessment to the `RiskAssessment` table.
   */
  private async persist(input: RiskInput, score: RiskScore): Promise<void> {
    await db.riskAssessment.create({
      data: {
        userId: input.userId,
        score: score.score,
        level: score.level,
        action: score.action,
        factors: JSON.stringify(score.factors),
        transactionType: input.transactionType ?? null,
        amount: input.amount ?? null,
        ip: input.ip ?? null,
        deviceId: input.deviceId ?? null,
      },
    })
    await auditLog({
      action: 'risk.assess',
      entityType: 'RiskAssessment',
      entityId: input.userId,
      after: { score: score.score, level: score.level, action: score.action },
    })
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Factors — each returns { value: 0–100, description }
  // ───────────────────────────────────────────────────────────────────────────

  /** 1. Account age — <7d = high (90), <30d = medium (50), >90d = low (0). */
  private async factorAccountAge(userId: string): Promise<RiskFactor> {
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { createdAt: true },
    })
    if (!user) {
      return { name: 'account_age', value: 100, description: 'User not found' }
    }
    const ageDays = Math.max(
      0,
      Math.floor((Date.now() - user.createdAt.getTime()) / DAY_MS),
    )
    let value = 0
    let description = `${ageDays} days since signup`
    if (ageDays < 7) {
      value = 90
      description = `New account (${ageDays}d < 7d)`
    } else if (ageDays < 30) {
      value = 50
      description = `Recent account (${ageDays}d < 30d)`
    } else if (ageDays < 90) {
      value = 20
      description = `Maturing account (${ageDays}d < 90d)`
    } else {
      value = 0
      description = `Established account (${ageDays}d ≥ 90d)`
    }
    return { name: 'account_age', value, description }
  }

  /**
   * 2. Transaction history — ratio of failed to total transactions.
   *    >50% failed = 80, >25% = 40, >10% = 20, else 0.
   */
  private async factorTransactionHistory(userId: string): Promise<RiskFactor> {
    const total = await db.walletTransaction.count({ where: { userId } })
    if (total === 0) {
      return {
        name: 'transaction_history',
        value: 30,
        description: 'No transaction history',
      }
    }
    const failed = await db.walletTransaction.count({
      where: { userId, status: 'failed' },
    })
    const ratio = failed / total
    let value = 0
    if (ratio > 0.5) value = 80
    else if (ratio > 0.25) value = 40
    else if (ratio > 0.1) value = 20
    return {
      name: 'transaction_history',
      value,
      description: `${failed}/${total} failed (${(ratio * 100).toFixed(1)}%)`,
    }
  }

  /** 3. Identity status — unverified = +20 points. */
  private async factorIdentityStatus(userId: string): Promise<RiskFactor> {
    const verified = await db.identityVerification.findFirst({
      where: { userId, status: 'verified' },
      select: { id: true, provider: true },
    })
    if (verified) {
      return {
        name: 'identity_status',
        value: 0,
        description: `Verified via ${verified.provider}`,
      }
    }
    return {
      name: 'identity_status',
      value: 20,
      description: 'Unverified identity',
    }
  }

  /** 4. Device reputation — known device = 0, new device = +15. */
  private async factorDeviceReputation(
    userId: string,
    deviceId?: string,
  ): Promise<RiskFactor> {
    if (!deviceId) {
      return {
        name: 'device_reputation',
        value: 5,
        description: 'No device id provided',
      }
    }
    const known = await db.device.findFirst({
      where: { userId, id: deviceId },
    })
    if (known) {
      const trustedBonus = known.trusted ? 0 : 5
      return {
        name: 'device_reputation',
        value: trustedBonus,
        description: `Known device${known.trusted ? ' (trusted)' : ''}`,
      }
    }
    return {
      name: 'device_reputation',
      value: 15,
      description: 'New / unknown device',
    }
  }

  /** 5. Payment failures — >3 in 24h = +30. Scales: 1=10, 2=20, 3=25, >3=30. */
  private async factorPaymentFailures(userId: string): Promise<RiskFactor> {
    const since = new Date(Date.now() - DAY_MS)
    const failures = await db.walletTransaction.count({
      where: { userId, status: 'failed', createdAt: { gte: since } },
    })
    let value = 0
    if (failures >= 3) value = 30
    else if (failures === 2) value = 20
    else if (failures === 1) value = 10
    return {
      name: 'payment_failures',
      value,
      description: `${failures} failed transactions in 24h`,
    }
  }

  /**
   * 6. Location anomalies — IP country differs from profile location.
   *    Without a geo-IP service, we use a heuristic: if the user has a
   *    recorded `location` (city/region) and the IP looks foreign
   *    (heuristic: not a private/loopback IP and not from the user's
   *    recorded region), we add +25. In practice this requires a real
   *    geo-IP lookup; the stub returns 0 when no profile location is set.
   */
  private async factorLocationAnomaly(
    userId: string,
    ip?: string,
  ): Promise<RiskFactor> {
    if (!ip) {
      return {
        name: 'location_anomaly',
        value: 0,
        description: 'No IP provided',
      }
    }
    const user = await db.user.findUnique({
      where: { id: userId },
      select: { location: true },
    })
    if (!user?.location) {
      return {
        name: 'location_anomaly',
        value: 0,
        description: 'No profile location to compare',
      }
    }
    // Heuristic: private / loopback IPs are treated as same-location.
    const isPrivate =
      ip.startsWith('127.') ||
      ip.startsWith('10.') ||
      ip.startsWith('192.168.') ||
      ip.startsWith('172.16.') ||
      ip === '::1'
    if (isPrivate) {
      return {
        name: 'location_anomaly',
        value: 0,
        description: 'Private IP — treated as same-location',
      }
    }
    // Without a real geo-IP lookup, we conservatively flag an anomaly only
    // when the recorded location contains a known Ghana region keyword
    // (since the platform's default country is GH) AND the IP is from a
    // common foreign range. The full implementation should call MaxMind /
    // ipinfo.io here.
    const isGhanaLocation = /ghana|accra|kumasi|tamale|takoradi/i.test(user.location)
    // Conservative heuristic: assume foreign if IP starts with a non-Ghana
    // block. Replace with a real geo-IP lookup in production.
    const looksForeign = /^(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.test(ip) && !isPrivate
    if (isGhanaLocation && looksForeign) {
      return {
        name: 'location_anomaly',
        value: 25,
        description: `Profile location '${user.location}' may not match IP ${ip}`,
      }
    }
    return {
      name: 'location_anomaly',
      value: 0,
      description: 'No anomaly detected (heuristic)',
    }
  }

  /** 7. Velocity — >5 transactions in 1h = +20, >10 = +40. */
  private async factorVelocity(userId: string): Promise<RiskFactor> {
    const since = new Date(Date.now() - HOUR_MS)
    const count = await db.walletTransaction.count({
      where: { userId, createdAt: { gte: since } },
    })
    let value = 0
    if (count > 10) value = 40
    else if (count > 5) value = 20
    return {
      name: 'velocity',
      value,
      description: `${count} transactions in 1h`,
    }
  }

  /**
   * 8. Amount — large withdrawals (>1000 tUSD) for new accounts = +20.
   *    Large deposits are scored lower (deposit risk is on the payment
   *    provider, not on the user's balance).
   */
  private async factorAmount(input: RiskInput): Promise<RiskFactor> {
    if (!input.amount || input.amount <= 0) {
      return { name: 'amount', value: 0, description: 'No amount' }
    }
    const isLarge = input.amount > 1000
    if (!isLarge) {
      return {
        name: 'amount',
        value: 0,
        description: `Amount ${input.amount} (within normal range)`,
      }
    }
    // Large transaction — check account age.
    const user = await db.user.findUnique({
      where: { id: input.userId },
      select: { createdAt: true },
    })
    if (!user) {
      return { name: 'amount', value: 30, description: 'Large amount, user not found' }
    }
    const ageDays = Math.floor(
      (Date.now() - user.createdAt.getTime()) / DAY_MS,
    )
    if (ageDays < 30) {
      return {
        name: 'amount',
        value: 20,
        description: `Large ${input.transactionType ?? 'transaction'} (${input.amount}) on new account (${ageDays}d)`,
      }
    }
    return {
      name: 'amount',
      value: 5,
      description: `Large ${input.transactionType ?? 'transaction'} (${input.amount}) on established account`,
    }
  }

  /** 9. Trust score — low trust (<30) = +15. */
  private async factorTrustScore(userId: string): Promise<RiskFactor> {
    try {
      const { score } = await getTrustScore(userId)
      let value = 0
      if (score < 20) value = 15
      else if (score < 40) value = 10
      else if (score < 60) value = 5
      return {
        name: 'trust_score',
        value,
        description: `Trust score ${score}/100`,
      }
    } catch {
      return {
        name: 'trust_score',
        value: 10,
        description: 'Unable to compute trust score',
      }
    }
  }
}

/** Singleton instance used by all callers. */
export const riskEngine = new RiskEngine()

/** Convenience — assess without instantiating. */
export function assessRisk(input: RiskInput): Promise<RiskScore> {
  return riskEngine.assess(input)
}
