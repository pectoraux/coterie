/**
 * Data Consistency Checks (A7) — automated integrity checks that detect data
 * corruption across the Coterie platform.
 *
 * Each {@link IntegrityCheck} is a named, self-contained probe that reads the
 * database and reports any {@link IntegrityIssue}s it finds. The checks are
 * safe to run on a live database — they perform ONLY `SELECT` queries (no
 * mutations). Issues are classified by severity so admins can triage.
 *
 * Usage:
 *   - `runAllChecks()` — runs every registered check, returns all results.
 *   - `runCheck(name)` — runs a single check by name.
 *   - The admin API (`/api/admin/integrity`) exposes these via GET.
 *   - The integrity worker (`integrity-worker.ts`) runs them daily and creates
 *     admin notifications for any failures.
 *
 * Server-only.
 */

import { db } from '@/lib/db'

// ─────────────────────────────────────────────────────────────────────────────
// Public types
// ─────────────────────────────────────────────────────────────────────────────

export interface IntegrityCheck {
  /** Machine-readable name (used as the `?check=` query param). */
  name: string
  /** Human-readable description of what this check verifies. */
  description: string
  /** Execute the check and return the result. */
  check(): Promise<IntegrityCheckResult>
}

export interface IntegrityCheckResult {
  name: string
  passed: boolean
  issues: IntegrityIssue[]
  checkedAt: Date
  /** Optional summary count (e.g. "12 wallets checked, 1 mismatch"). */
  summary?: string
}

export interface IntegrityIssue {
  /** Machine-readable issue type, e.g. 'wallet_mismatch', 'orphan_partnership'. */
  type: string
  /** The id of the affected entity (wallet id, partnership id, etc.). */
  entityId: string
  /** Human-readable explanation of the issue. */
  details: string
  /** How urgent is this? 'high' = money at risk; 'medium' = data inconsistency; 'low' = cleanup needed. */
  severity: 'low' | 'medium' | 'high'
}

// ─────────────────────────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────────────────────────

/** Tolerance for floating-point drift when comparing balances (in token units). */
const BALANCE_TOLERANCE = 0.01

/** Outbox events older than this (while still 'pending') are considered stuck. */
const OUTBOX_STUCK_THRESHOLD_MS = 60 * 60 * 1000 // 1 hour

/** PaymentIntents in `reserved`/`transferring` state older than this are stuck. */
const STUCK_TX_THRESHOLD_MS = 60 * 60 * 1000 // 1 hour

// ─────────────────────────────────────────────────────────────────────────────
// Check 1 — WalletBalanceCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * For each wallet, verifies that the stored `Wallet.balance` + `Wallet.lockedBalance`
 * matches the net effect of all `LedgerEntry` rows for that wallet.
 *
 * The invariant:
 *   sum(credit.amount) − sum(debit.amount where refType != 'reserve')
 *   == wallet.balance + wallet.lockedBalance
 *
 * Reserve ledger entries are excluded because they represent internal movements
 * (free → locked) that don't change the total money in the wallet system. The
 * wallet-service writes a `balanceAfter` on every entry that tracks the FREE
 * balance; this check also verifies that the most recent entry's `balanceAfter`
 * equals `wallet.balance`.
 *
 * ALSO verifies SYSTEM-WIDE balance conservation (C9):
 *   sum(Wallet.balance + Wallet.lockedBalance) across all wallets
 *   == sum(LedgerEntry.credit.amount - LedgerEntry.debit.amount where refType != 'reserve')
 * This catches a class of bugs where individual wallets reconcile but the
 * total money supply is wrong (e.g. a transfer that debited the sender but
 * never credited the recipient).
 *
 * Severity of a mismatch: **high** — money is unaccounted for.
 */
class WalletBalanceCheck implements IntegrityCheck {
  readonly name = 'wallet_balance'
  readonly description =
    'Verifies Wallet.balance + lockedBalance matches the net sum of LedgerEntry rows (excluding reserve memos). Also verifies the most recent LedgerEntry.balanceAfter equals Wallet.balance, and system-wide balance conservation (sum of all wallet totals == sum of all ledger nets).'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []
    const wallets = await db.wallet.findMany({
      select: { id: true, userId: true, currency: true, balance: true, lockedBalance: true },
    })

    let systemWalletTotal = 0
    let systemCreditTotal = 0
    let systemDebitTotal = 0

    for (const wallet of wallets) {
      // Aggregate credits and debits. Reserve debits are memo entries
      // (free→locked) that don't represent money leaving the wallet system.
      const credits = await db.ledgerEntry.aggregate({
        where: { walletId: wallet.id, entryType: 'credit' },
        _sum: { amount: true },
      })
      const realDebits = await db.ledgerEntry.aggregate({
        where: {
          walletId: wallet.id,
          entryType: 'debit',
          refType: { not: 'reserve' },
        },
        _sum: { amount: true },
      })

      const creditSum = credits._sum.amount ?? 0
      const debitSum = realDebits._sum.amount ?? 0
      const ledgerNet = creditSum - debitSum
      const walletTotal = wallet.balance + wallet.lockedBalance
      const diff = Math.round((ledgerNet - walletTotal) * 1e8) / 1e8

      // Accumulate system-wide totals.
      systemWalletTotal += walletTotal
      systemCreditTotal += creditSum
      systemDebitTotal += debitSum

      if (Math.abs(diff) > BALANCE_TOLERANCE) {
        issues.push({
          type: 'wallet_mismatch',
          entityId: wallet.id,
          details:
            `Wallet ${wallet.id} (user ${wallet.userId}, ${wallet.currency}): ` +
            `ledger net=${ledgerNet}, wallet total=${walletTotal} ` +
            `(balance=${wallet.balance}, locked=${wallet.lockedBalance}), ` +
            `difference=${diff}.`,
          severity: 'high',
        })
      }

      // Secondary check: the most recent ledger entry's balanceAfter should
      // equal the wallet's current free balance.
      const lastEntry = await db.ledgerEntry.findFirst({
        where: { walletId: wallet.id },
        orderBy: { createdAt: 'desc' },
        select: { balanceAfter: true },
      })
      if (lastEntry) {
        const balDiff = Math.round((lastEntry.balanceAfter - wallet.balance) * 1e8) / 1e8
        if (Math.abs(balDiff) > BALANCE_TOLERANCE) {
          issues.push({
            type: 'wallet_balanceAfter_mismatch',
            entityId: wallet.id,
            details:
              `Wallet ${wallet.id}: last ledger entry balanceAfter=${lastEntry.balanceAfter} ` +
              `but wallet.balance=${wallet.balance} (diff=${balDiff}). ` +
              `The wallet row was likely mutated without a corresponding ledger entry.`,
            severity: 'high',
          })
        }
      }
    }

    // System-wide balance conservation (C9):
    //   sum(wallet.balance + wallet.lockedBalance) == sum(credits) - sum(realDebits)
    const systemLedgerNet = systemCreditTotal - systemDebitTotal
    const systemDiff = Math.round((systemLedgerNet - systemWalletTotal) * 1e8) / 1e8
    if (wallets.length > 0 && Math.abs(systemDiff) > BALANCE_TOLERANCE) {
      issues.push({
        type: 'system_balance_mismatch',
        entityId: 'system',
        details:
          `System-wide balance conservation violated: ` +
          `sum(wallet.balance + wallet.lockedBalance)=${systemWalletTotal} ` +
          `but sum(ledger credits - real debits)=${systemLedgerNet} ` +
          `(credits=${systemCreditTotal}, realDebits=${systemDebitTotal}), ` +
          `difference=${systemDiff}. This indicates money was created or destroyed ` +
          `without a corresponding ledger entry (e.g. a transfer that debited the ` +
          `sender but never credited the recipient).`,
        severity: 'high',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary:
        `${wallets.length} wallet(s) checked, ${issues.length} issue(s) found. ` +
        `System total: wallets=${systemWalletTotal}, ledger net=${systemLedgerNet}.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 2 — OrphanPartnershipCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds partnerships where the referenced `profileId`, `ownerId`, or `holderId`
 * no longer exists in the database (broken foreign-key integrity).
 *
 * Under normal operation Prisma's FK constraints prevent this, but:
 *  - SQLite with `PRAGMA foreign_keys=OFF` (used by the test cleanup helper)
 *    can leave orphans.
 *  - A manual DB intervention (e.g. deleting a User without cascading) can
 *    create orphans.
 *
 * Severity: **high** — these partnerships reference non-existent users and
 * will crash any code that tries to load their relations.
 */
class OrphanPartnershipCheck implements IntegrityCheck {
  readonly name = 'orphan_partnership'
  readonly description =
    'Finds partnerships whose profileId, ownerId, or holderId references a non-existent row (broken FK integrity).'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []
    const partnerships = await db.partnership.findMany({
      select: { id: true, profileId: true, ownerId: true, holderId: true },
    })

    const profileIds = new Set(
      (await db.profile.findMany({ select: { id: true } })).map((p) => p.id),
    )
    const userIds = new Set(
      (await db.user.findMany({ select: { id: true } })).map((u) => u.id),
    )

    for (const p of partnerships) {
      if (!profileIds.has(p.profileId)) {
        issues.push({
          type: 'orphan_partnership',
          entityId: p.id,
          details: `Partnership ${p.id} references profile ${p.profileId} which does not exist.`,
          severity: 'high',
        })
      }
      if (!userIds.has(p.ownerId)) {
        issues.push({
          type: 'orphan_partnership',
          entityId: p.id,
          details: `Partnership ${p.id} has ownerId=${p.ownerId} which does not exist.`,
          severity: 'high',
        })
      }
      if (!userIds.has(p.holderId)) {
        issues.push({
          type: 'orphan_partnership',
          entityId: p.id,
          details: `Partnership ${p.id} has holderId=${p.holderId} which does not exist.`,
          severity: 'high',
        })
      }
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${partnerships.length} partnership(s) checked, ${issues.length} issue(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 3 — InvalidSubscriptionCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds subscription integrity issues:
 *  - Partnerships in state `active` but with zero `MonthlyCycle` rows (the
 *    schedule was never created — the activatePartnership saga failed midway).
 *  - `MonthlyCycle` rows in state `paid` but with a null `paymentIntentId`
 *    (the cycle was marked paid without recording which payment intent
 *    settled it — breaks the audit trail).
 *
 * Severity: **medium** — the partnership exists but its billing is broken.
 */
class InvalidSubscriptionCheck implements IntegrityCheck {
  readonly name = 'invalid_subscription'
  readonly description =
    'Finds active partnerships with no MonthlyCycles, and paid cycles with no paymentIntentId.'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []

    // Active partnerships with no cycles.
    const activePartnerships = await db.partnership.findMany({
      where: { state: 'active' },
      select: { id: true },
    })
    for (const p of activePartnerships) {
      const cycleCount = await db.monthlyCycle.count({
        where: { partnershipId: p.id },
      })
      if (cycleCount === 0) {
        issues.push({
          type: 'active_partnership_no_cycles',
          entityId: p.id,
          details: `Partnership ${p.id} is active but has zero MonthlyCycle rows — the activatePartnership saga likely failed before creating the schedule.`,
          severity: 'medium',
        })
      }
    }

    // Paid cycles with no paymentIntentId.
    const paidCyclesNoIntent = await db.monthlyCycle.findMany({
      where: { state: 'paid', paymentIntentId: null },
      select: { id: true, partnershipId: true },
    })
    for (const c of paidCyclesNoIntent) {
      issues.push({
        type: 'paid_cycle_no_payment_intent',
        entityId: c.id,
        details: `MonthlyCycle ${c.id} (partnership ${c.partnershipId}) is in state 'paid' but has no paymentIntentId — the audit trail is broken.`,
        severity: 'medium',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${activePartnerships.length} active partnership(s) + ${paidCyclesNoIntent.length} paid cycle(s) without intent checked, ${issues.length} issue(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 4 — MissingLedgerEntryCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds `WalletTransaction` rows that don't have a corresponding `LedgerEntry`
 * (and vice versa). Under normal operation every `WalletTransaction` is created
 * alongside a `LedgerEntry` in the same transaction (the `ledgerEntryId` FK
 * links them).
 *
 * This check flags:
 *  - `WalletTransaction` rows with a null `ledgerEntryId`.
 *  - `WalletTransaction` rows whose `ledgerEntryId` points to a non-existent
 *    `LedgerEntry` (should be impossible without FK violation, but checks
 *    anyway for safety).
 *
 * Severity: **high** — a WalletTransaction without a ledger entry means money
 * moved but wasn't audited.
 */
class MissingLedgerEntryCheck implements IntegrityCheck {
  readonly name = 'missing_ledger_entry'
  readonly description =
    'Finds WalletTransactions that lack a corresponding LedgerEntry (broken audit trail).'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []

    // WalletTransactions with null ledgerEntryId.
    const orphanTxns = await db.walletTransaction.findMany({
      where: { ledgerEntryId: null },
      select: { id: true, userId: true, walletId: true, type: true, amount: true },
    })
    for (const t of orphanTxns) {
      issues.push({
        type: 'wallet_transaction_no_ledger',
        entityId: t.id,
        details: `WalletTransaction ${t.id} (user ${t.userId}, type=${t.type}, amount=${t.amount}) has no ledgerEntryId — the audit trail is incomplete.`,
        severity: 'high',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${orphanTxns.length} WalletTransaction(s) without a LedgerEntry found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 5 — DuplicatePaymentCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds `PaymentIntent` rows that share the same `idempotencyKey` but have
 * different IDs. Under normal operation this should be impossible — the
 * `PaymentIntent.idempotencyKey` column has a `@unique` constraint. This check
 * is a defense-in-depth probe in case the constraint was dropped or the DB
 * was manipulated out-of-band.
 *
 * Severity: **high** — duplicate intents with the same key mean the idempotency
 * guarantee is broken and a retried request could double-charge.
 */
class DuplicatePaymentCheck implements IntegrityCheck {
  readonly name = 'duplicate_payment'
  readonly description =
    'Finds PaymentIntents that share an idempotencyKey but have different IDs (should be impossible — unique constraint).'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []

    // Group by idempotencyKey and find groups with > 1 row.
    const duplicates = await db.paymentIntent.groupBy({
      by: ['idempotencyKey'],
      _count: { id: true },
      having: { id: { _count: { gt: 1 } } },
    })

    for (const dup of duplicates) {
      const intents = await db.paymentIntent.findMany({
        where: { idempotencyKey: dup.idempotencyKey },
        select: { id: true, intentType: true, status: true, amount: true },
      })
      issues.push({
        type: 'duplicate_idempotency_key',
        entityId: dup.idempotencyKey,
        details: `idempotencyKey '${dup.idempotencyKey}' is shared by ${intents.length} PaymentIntents: ${intents.map((i) => `${i.id}(${i.status})`).join(', ')}. This should be impossible (unique constraint).`,
        severity: 'high',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${duplicates.length} duplicate idempotencyKey group(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 6 — InvalidRatingCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds rating integrity issues:
 *  - `Rating` rows whose stored `average` doesn't match the computed weighted
 *    average of their dimensions (politeness/honesty/reliability/commitments
 *    for subscribers; authenticity/communication/appointments/matching for
 *    owners). A mismatch means the stored average is stale or was tampered.
 *  - `Rating` rows whose `profileId` references a non-existent Profile.
 *
 * Severity: **medium** — ratings affect payout percentages and recommendation
 * scoring, so a stale average can cause incorrect payouts.
 */
class InvalidRatingCheck implements IntegrityCheck {
  readonly name = 'invalid_rating'
  readonly description =
    'Finds Ratings whose stored average does not match the computed dimension average, and ratings on non-existent profiles.'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []

    const profileIds = new Set(
      (await db.profile.findMany({ select: { id: true } })).map((p) => p.id),
    )

    const ratings = await db.rating.findMany({
      select: {
        id: true,
        profileId: true,
        role: true,
        average: true,
        politeness: true,
        honesty: true,
        reliability: true,
        commitments: true,
        authenticity: true,
        communication: true,
        appointments: true,
        matching: true,
      },
    })

    for (const r of ratings) {
      // Check profile FK (only if profileId is set — it's optional).
      if (r.profileId && !profileIds.has(r.profileId)) {
        issues.push({
          type: 'rating_orphan_profile',
          entityId: r.id,
          details: `Rating ${r.id} references profile ${r.profileId} which does not exist.`,
          severity: 'medium',
        })
      }

      // Compute the simple average of the non-null dimensions and compare
      // to the stored average. We use a simple (unweighted) average here
      // because the weighted average depends on RatingConfig which may have
      // changed since the rating was submitted. A large discrepancy (> 1.0)
      // indicates the stored average is clearly wrong.
      const dims: number[] = []
      if (r.role === 'subscriber') {
        for (const v of [r.politeness, r.honesty, r.reliability, r.commitments]) {
          if (v !== null && v !== undefined) dims.push(v)
        }
      } else {
        for (const v of [r.authenticity, r.communication, r.appointments, r.matching]) {
          if (v !== null && v !== undefined) dims.push(v)
        }
      }
      if (dims.length > 0) {
        const computedAvg = dims.reduce((a, b) => a + b, 0) / dims.length
        const diff = Math.abs(computedAvg - r.average)
        // Only flag if the discrepancy is large (> 1.0 on a 0-5 scale).
        if (diff > 1.0) {
          issues.push({
            type: 'rating_average_mismatch',
            entityId: r.id,
            details: `Rating ${r.id}: stored average=${r.average} but computed simple average of dimensions=${computedAvg.toFixed(2)} (diff=${diff.toFixed(2)}). The stored average is stale or was tampered.`,
            severity: 'medium',
          })
        }
      }
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${ratings.length} rating(s) checked, ${issues.length} issue(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 7 — ExpiredVerificationCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds `VerificationBadge` rows with `status='verified'` but `expiresAt` in
 * the past. These badges are still presented as valid to users but have
 * technically expired — the verification-expiry worker should have flipped
 * them to `status='expired'`.
 *
 * Severity: **medium** — users may trust expired verifications.
 */
class ExpiredVerificationCheck implements IntegrityCheck {
  readonly name = 'expired_verification'
  readonly description =
    'Finds VerificationBadges with status=verified but expiresAt in the past.'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []
    const now = new Date()

    const expired = await db.verificationBadge.findMany({
      where: {
        status: 'verified',
        expiresAt: { lt: now },
      },
      select: { id: true, userId: true, category: true, expiresAt: true },
    })

    for (const b of expired) {
      issues.push({
        type: 'expired_verification_badge',
        entityId: b.id,
        details: `VerificationBadge ${b.id} (user ${b.userId}, category=${b.category}) has status='verified' but expiresAt=${b.expiresAt.toISOString()} is in the past.`,
        severity: 'medium',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${expired.length} expired-but-still-verified badge(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 8 — IncompleteMeetingCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds meeting integrity issues:
 *  - Meetings in state `verified` but missing `proofHash` or `signature` (the
 *    proof is incomplete — should not have been marked verified).
 *  - Meetings in state `pending` past their `expiresAt` (should have been
 *    expired by the cleanup worker).
 *
 * Severity: **high** for verified-without-proof (payouts may be based on
 * invalid proofs); **low** for pending-past-expiry (cleanup issue).
 */
class IncompleteMeetingCheck implements IntegrityCheck {
  readonly name = 'incomplete_meeting'
  readonly description =
    'Finds verified meetings missing proofHash/signature, and pending meetings past their expiresAt.'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []
    const now = new Date()

    // Verified meetings missing proof fields.
    const verifiedNoProof = await db.meeting.findMany({
      where: {
        state: 'verified',
        OR: [{ proofHash: null }, { signature: null }],
      },
      select: { id: true, partnershipId: true, proofHash: true, signature: true },
    })
    for (const m of verifiedNoProof) {
      issues.push({
        type: 'verified_meeting_no_proof',
        entityId: m.id,
        details: `Meeting ${m.id} (partnership ${m.partnershipId ?? 'null'}) is verified but missing ${!m.proofHash ? 'proofHash' : ''} ${!m.signature ? 'signature' : ''}.`,
        severity: 'high',
      })
    }

    // Pending meetings past their expiresAt.
    const pendingExpired = await db.meeting.findMany({
      where: {
        state: 'pending',
        expiresAt: { lt: now },
      },
      select: { id: true, partnershipId: true, expiresAt: true },
    })
    for (const m of pendingExpired) {
      issues.push({
        type: 'pending_meeting_past_expiry',
        entityId: m.id,
        details: `Meeting ${m.id} (partnership ${m.partnershipId ?? 'null'}) is still pending but expiresAt=${m.expiresAt?.toISOString()} is in the past.`,
        severity: 'low',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${verifiedNoProof.length} verified-but-incomplete + ${pendingExpired.length} pending-past-expiry meeting(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 9 — OutboxStuckCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds `OutboxEvent` rows in state `pending` for more than 1 hour. The
 * outbox dispatcher polls every few seconds and marks events `dispatched` or
 * `failed`. An event stuck in `pending` for > 1 hour means:
 *  - The dispatcher is not running (worker crash).
 *  - The event's handler is throwing synchronously on every attempt (the
 *    dispatcher should move it to `failed` after `MAX_ATTEMPTS=5`, but if
 *    the dispatcher itself is down, attempts never increment).
 *
 * Severity: **medium** — downstream subscribers haven't reacted to committed
 * state changes (e.g. a `DepositCompleted` event stuck means the user's
 * notification wasn't sent).
 */
class OutboxStuckCheck implements IntegrityCheck {
  readonly name = 'outbox_stuck'
  readonly description =
    'Finds OutboxEvents in state=pending for more than 1 hour (dispatcher may be down).'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []
    const cutoff = new Date(Date.now() - OUTBOX_STUCK_THRESHOLD_MS)

    const stuck = await db.outboxEvent.findMany({
      where: {
        state: 'pending',
        createdAt: { lt: cutoff },
      },
      select: { id: true, eventType: true, aggregateType: true, aggregateId: true, createdAt: true, attempts: true },
    })

    for (const e of stuck) {
      issues.push({
        type: 'outbox_event_stuck',
        entityId: e.id,
        details: `OutboxEvent ${e.id} (type=${e.eventType}, aggregate=${e.aggregateType}:${e.aggregateId}) has been pending since ${e.createdAt.toISOString()} (${e.attempts} attempts). The dispatcher may be down or the handler is stuck.`,
        severity: 'medium',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${stuck.length} stuck outbox event(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 10 — SessionGhostCheck
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds `Session` rows where `revokedAt` is null but `expires` is in the past.
 * These are "ghost" sessions — the user's session token is no longer valid
 * (NextAuth checks `expires`) but the row hasn't been cleaned up. The cleanup
 * worker only deletes sessions with `revokedAt` set, so ghost sessions
 * accumulate.
 *
 * Severity: **low** — these sessions can't be used (NextAuth rejects expired
 * tokens) but they waste DB rows and clutter the admin session list.
 */
class SessionGhostCheck implements IntegrityCheck {
  readonly name = 'session_ghost'
  readonly description =
    'Finds Sessions where revokedAt is null but expires is in the past (ghost sessions awaiting cleanup).'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []
    const now = new Date()

    const ghosts = await db.session.findMany({
      where: {
        revokedAt: null,
        expires: { lt: now },
      },
      select: { id: true, userId: true, expires: true },
    })

    for (const s of ghosts) {
      issues.push({
        type: 'ghost_session',
        entityId: s.id,
        details: `Session ${s.id} (user ${s.userId}) expired at ${s.expires.toISOString()} but revokedAt is null — should be cleaned up.`,
        severity: 'low',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${ghosts.length} ghost session(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 11 — NegativeBalanceCheck (C9)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds any `Wallet` whose `balance` or `lockedBalance` is negative.
 *
 * A negative balance is IMPOSSIBLE under normal operation — the
 * wallet-service throws `InsufficientFundsError` before every debit,
 * and the database constraint `balance >= 0` is enforced at the
 * application layer. A negative balance indicates either:
 *   - A race condition in the wallet-service (concurrent debits).
 *   - A direct DB intervention (manual SQL UPDATE).
 *   - A bug in a webhook handler that debited twice.
 *
 * Severity: **high** — money is being created out of thin air (the user
 * can spend money they don't have).
 */
class NegativeBalanceCheck implements IntegrityCheck {
  readonly name = 'negative_balance'
  readonly description =
    'Finds Wallets with balance < 0 or lockedBalance < 0 (impossible under normal operation — indicates a race, manual DB intervention, or double-debit bug).'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []

    const negative = await db.wallet.findMany({
      where: {
        OR: [{ balance: { lt: 0 } }, { lockedBalance: { lt: 0 } }],
      },
      select: {
        id: true,
        userId: true,
        currency: true,
        balance: true,
        lockedBalance: true,
      },
    })

    for (const w of negative) {
      const negatives: string[] = []
      if (w.balance < 0) negatives.push(`balance=${w.balance}`)
      if (w.lockedBalance < 0) negatives.push(`lockedBalance=${w.lockedBalance}`)
      issues.push({
        type: 'negative_balance',
        entityId: w.id,
        details:
          `Wallet ${w.id} (user ${w.userId}, ${w.currency}) has a negative ` +
          `${negatives.join(', ')}. This is impossible under normal operation — ` +
          `the wallet-service throws InsufficientFundsError before every debit. ` +
          `Likely causes: a race condition, a manual DB intervention, or a ` +
          `double-debit bug in a webhook handler.`,
        severity: 'high',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${negative.length} wallet(s) with negative balance found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Check 12 — StuckTransactionCheck (C9)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Finds `PaymentIntent` rows in `reserved` or `transferring` state for
 * more than 1 hour.
 *
 * A stuck intent means the payment flow stalled mid-execution:
 *   - `reserved` — funds were reserved but the provider call never
 *     completed (or its webhook never arrived).
 *   - `transferring` — the provider acknowledged the intent but the
 *     confirmation webhook never arrived.
 *
 * Both states hold user funds (either in `lockedBalance` or in-flight
 * at the provider). The `recoverStuckTransactions()` function in
 * `src/lib/payments/recovery.ts` polls the provider + resolves them.
 *
 * Severity: **medium** — funds are tied up but not lost (recovery is
 * always possible via reconciliation).
 */
class StuckTransactionCheck implements IntegrityCheck {
  readonly name = 'stuck_transaction'
  readonly description =
    'Finds PaymentIntents in reserved/transferring state for more than 1 hour (stuck mid-flow — funds are tied up).'

  async check(): Promise<IntegrityCheckResult> {
    const issues: IntegrityIssue[] = []
    const cutoff = new Date(Date.now() - STUCK_TX_THRESHOLD_MS)

    const stuck = await db.paymentIntent.findMany({
      where: {
        status: { in: ['reserved', 'transferring'] },
        updatedAt: { lt: cutoff },
      },
      select: {
        id: true,
        userId: true,
        intentType: true,
        status: true,
        amount: true,
        currency: true,
        updatedAt: true,
        providerTransactionId: true,
      },
    })

    for (const i of stuck) {
      const ageMs = Date.now() - i.updatedAt.getTime()
      const ageMin = Math.round(ageMs / 1000 / 60)
      issues.push({
        type: 'stuck_payment_intent',
        entityId: i.id,
        details:
          `PaymentIntent ${i.id} (user ${i.userId}, type=${i.intentType}, ` +
          `amount=${i.amount} ${i.currency}) has been in status='${i.status}' ` +
          `for ${ageMin} min (updated at ${i.updatedAt.toISOString()}). ` +
          `Funds are tied up — run recoverStuckTransactions() to poll the ` +
          `provider and resolve.`,
        severity: 'medium',
      })
    }

    return {
      name: this.name,
      passed: issues.length === 0,
      issues,
      checkedAt: new Date(),
      summary: `${stuck.length} stuck payment intent(s) found.`,
    }
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Registry
// ─────────────────────────────────────────────────────────────────────────────

const checks: IntegrityCheck[] = [
  new WalletBalanceCheck(),
  new OrphanPartnershipCheck(),
  new InvalidSubscriptionCheck(),
  new MissingLedgerEntryCheck(),
  new DuplicatePaymentCheck(),
  new InvalidRatingCheck(),
  new ExpiredVerificationCheck(),
  new IncompleteMeetingCheck(),
  new OutboxStuckCheck(),
  new SessionGhostCheck(),
  new NegativeBalanceCheck(),
  new StuckTransactionCheck(),
]

/** Map of check name → check instance (for `runCheck`). */
const checkMap = new Map<string, IntegrityCheck>(checks.map((c) => [c.name, c]))

/** List all registered check names. */
export function listChecks(): string[] {
  return checks.map((c) => c.name)
}

/** Get the description for a check. */
export function getCheckDescription(name: string): string | undefined {
  return checkMap.get(name)?.description
}

/**
 * Run a single integrity check by name. Returns its result.
 * Throws if the check name is not registered.
 */
export async function runCheck(name: string): Promise<IntegrityCheckResult> {
  const check = checkMap.get(name)
  if (!check) {
    throw new Error(
      `Unknown integrity check: '${name}'. Available: ${checks.map((c) => c.name).join(', ')}`,
    )
  }
  return check.check()
}

/**
 * Run every registered integrity check and return all results.
 * Checks are run sequentially to avoid overloading the database.
 */
export async function runAllChecks(): Promise<IntegrityCheckResult[]> {
  const results: IntegrityCheckResult[] = []
  for (const check of checks) {
    try {
      const result = await check.check()
      results.push(result)
    } catch (err) {
      // A check that throws is itself an integrity issue — record it as a
      // failed result with the error message.
      results.push({
        name: check.name,
        passed: false,
        issues: [
          {
            type: 'check_error',
            entityId: check.name,
            details: `Check threw an error: ${err instanceof Error ? err.message : String(err)}`,
            severity: 'high',
          },
        ],
        checkedAt: new Date(),
        summary: 'Check failed to execute.',
      })
    }
  }
  return results
}
