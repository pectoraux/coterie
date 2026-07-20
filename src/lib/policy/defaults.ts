/**
 * Default policy catalog — the baseline business rules.
 *
 * This file is the SINGLE declaration of every policy the engine knows
 * about. `policyEngine.seedDefaults()` walks this list and upserts each
 * policy into the DB (idempotent — existing policies are left alone so
 * admin overrides / values aren't clobbered).
 *
 * Each entry:
 *   - `key` — dot-notation unique identifier (e.g. `payment.platformFeePct`).
 *   - `name` — human-readable label.
 *   - `description` — optional long-form explanation.
 *   - `category` — one of {@link PolicyCategory}, used for grouping.
 *   - `type` — one of {@link PolicyType}, controls JSON parsing.
 *   - `defaultValue` — JSON-encoded fallback value (used when `value` is null
 *     AND no override matches the context).
 *
 * Migration note: these defaults REPLACE the hardcoded fields on
 * `AppConfig`. While the migration is in progress, both stores are kept
 * in sync — `AppConfig` is the legacy source, `Policy` is the new source.
 * Callers should prefer the Policy Engine; only legacy code paths still
 * read `AppConfig` directly.
 *
 * Server-only.
 */

import type { PolicyDefinition } from './types'

export const DEFAULT_POLICIES: readonly PolicyDefinition[] = [
  // ─── Partner ────────────────────────────────────────────────────────────
  {
    key: 'partner.maxSubscribers',
    name: 'Max Subscriptions Per User',
    description:
      'Maximum number of profiles a single user can subscribe to simultaneously.',
    category: 'partner',
    type: 'number',
    defaultValue: '5',
  },
  {
    key: 'partner.maxPartners',
    name: 'Max Partners Per Profile',
    description:
      'Maximum number of simultaneous subscribers a single profile can accept.',
    category: 'partner',
    type: 'number',
    defaultValue: '20',
  },
  {
    key: 'partner.minDuration',
    name: 'Minimum Partnership Duration',
    description: 'Shortest commitment a profile can require (monthly | yearly).',
    category: 'partner',
    type: 'string',
    defaultValue: '"monthly"',
  },

  // ─── Subscription ───────────────────────────────────────────────────────
  {
    key: 'subscription.gracePeriodDays',
    name: 'Subscription Grace Period (days)',
    description:
      'Number of days a subscription remains active after a failed renewal.',
    category: 'subscription',
    type: 'number',
    defaultValue: '3',
  },
  {
    key: 'subscription.renewalReminderDays',
    name: 'Renewal Reminder (days before)',
    description: 'How many days before renewal to send a reminder notification.',
    category: 'subscription',
    type: 'number',
    defaultValue: '7',
  },

  // ─── Payment ────────────────────────────────────────────────────────────
  {
    key: 'payment.platformFeePct',
    name: 'Platform Fee %',
    description: 'Percentage of each payment taken as platform fee.',
    category: 'payment',
    type: 'percentage',
    defaultValue: '10',
  },
  {
    key: 'payment.upkeepPct',
    name: 'Partner Upkeep %',
    description: 'Percentage of payment routed to the partner (profile owner).',
    category: 'payment',
    type: 'percentage',
    defaultValue: '60',
  },
  {
    key: 'payment.reservePct',
    name: 'Reserve %',
    description: 'Percentage held in reserve to cover disputes / chargebacks.',
    category: 'payment',
    type: 'percentage',
    defaultValue: '15',
  },
  {
    key: 'payment.escrowPct',
    name: 'Escrow %',
    description: 'Percentage held in escrow until partnership obligations are met.',
    category: 'payment',
    type: 'percentage',
    defaultValue: '15',
  },
  {
    key: 'payment.maxHagglingDiscountPct',
    name: 'Max Haggling Discount %',
    description: 'Maximum discount a partner can offer during haggling.',
    category: 'payment',
    type: 'percentage',
    defaultValue: '30',
  },
  {
    key: 'payment.minDeposit',
    name: 'Minimum Deposit',
    description: 'Smallest fiat amount a user can deposit into their wallet.',
    category: 'payment',
    type: 'number',
    defaultValue: '10',
  },
  {
    key: 'payment.maxDeposit',
    name: 'Maximum Deposit',
    description: 'Largest fiat amount a user can deposit in a single transaction.',
    category: 'payment',
    type: 'number',
    defaultValue: '50000',
  },
  {
    key: 'payment.minWithdrawal',
    name: 'Minimum Withdrawal',
    description: 'Smallest fiat amount a user can withdraw.',
    category: 'payment',
    type: 'number',
    defaultValue: '10',
  },
  {
    key: 'payment.withdrawalApprovalThreshold',
    name: 'Withdrawal Approval Threshold',
    description:
      'Withdrawals above this amount require manual admin approval.',
    category: 'payment',
    type: 'number',
    defaultValue: '1000',
  },

  // ─── Meeting ────────────────────────────────────────────────────────────
  {
    key: 'meeting.minDistanceM',
    name: 'Minimum Meeting Distance (m)',
    description:
      'Maximum acceptable distance between two devices at meeting time (spec: 1m).',
    category: 'meeting',
    type: 'number',
    defaultValue: '1.0',
  },
  {
    key: 'meeting.minDurationSec',
    name: 'Minimum Meeting Duration (sec)',
    description:
      'Minimum co-presence duration for a meeting to count (spec: 180s).',
    category: 'meeting',
    type: 'number',
    defaultValue: '180',
  },
  {
    key: 'meeting.proofTtlHours',
    name: 'Meeting Proof TTL (hours)',
    description: 'How long a meeting proof remains valid after creation.',
    category: 'meeting',
    type: 'number',
    defaultValue: '24',
  },
  {
    key: 'meeting.maxFraudFlags',
    name: 'Max Fraud Flags Before Rejection',
    description:
      'Number of fraud flags after which a meeting is auto-rejected.',
    category: 'meeting',
    type: 'number',
    defaultValue: '1',
  },

  // ─── Lottery ────────────────────────────────────────────────────────────
  {
    key: 'lottery.maxTicketsPerUser',
    name: 'Max Tickets Per User',
    description: 'Maximum tickets a single user can hold in one lottery.',
    category: 'lottery',
    type: 'number',
    defaultValue: '100',
  },
  {
    key: 'lottery.minTicketPrice',
    name: 'Minimum Ticket Price',
    description: 'Lowest allowed ticket price (in twin tokens).',
    category: 'lottery',
    type: 'number',
    defaultValue: '1',
  },
  {
    key: 'lottery.maxDuration',
    name: 'Max Lottery Duration (days)',
    description: 'Longest a lottery can run before auto-drawing.',
    category: 'lottery',
    type: 'number',
    defaultValue: '90',
  },

  // ─── Verification ───────────────────────────────────────────────────────
  {
    key: 'verification.stdValidityDays',
    name: 'STD Verification Validity (days)',
    description: 'How long an STD test result remains valid.',
    category: 'verification',
    type: 'number',
    defaultValue: '90',
  },
  {
    key: 'verification.photoValidityDays',
    name: 'Photo Verification Validity (days)',
    description: 'How long a photo verification remains valid.',
    category: 'verification',
    type: 'number',
    defaultValue: '365',
  },
  {
    key: 'verification.videoValidityDays',
    name: 'Video Verification Validity (days)',
    description: 'How long a video verification remains valid.',
    category: 'verification',
    type: 'number',
    defaultValue: '180',
  },

  // ─── Rating ─────────────────────────────────────────────────────────────
  {
    key: 'rating.minForPayout',
    name: 'Minimum Rating for Payout',
    description: 'Minimum rating a partner must receive to be eligible for payout.',
    category: 'rating',
    type: 'number',
    defaultValue: '1',
  },
  {
    key: 'rating.payoutMap',
    name: 'Rating → Payout % Map',
    description:
      'JSON array mapping a rating (1-5) to the payout percentage the partner receives.',
    category: 'rating',
    type: 'json',
    defaultValue:
      '[{"rating":1,"payout":40},{"rating":2,"payout":50},{"rating":3,"payout":60},{"rating":4,"payout":70},{"rating":5,"payout":80}]',
  },

  // ─── Recommendation ─────────────────────────────────────────────────────
  {
    key: 'recommendation.weights',
    name: 'Recommendation Scorer Weights',
    description:
      'JSON object of feature weights used by the weighted-sum recommendation scorer.',
    category: 'recommendation',
    type: 'json',
    defaultValue:
      '{"distance":0.32,"verification":0.2,"rating":0.18,"interests":0.12,"response":0.1,"activity":0.08}',
  },
  {
    key: 'recommendation.snapshotTtlMs',
    name: 'Recommendation Snapshot TTL (ms)',
    description: 'How long a recommendation snapshot remains cached.',
    category: 'recommendation',
    type: 'number',
    defaultValue: '300000',
  },
  {
    key: 'recommendation.maxResults',
    name: 'Max Recommendations',
    description: 'Maximum number of recommendations returned per request.',
    category: 'recommendation',
    type: 'number',
    defaultValue: '50',
  },

  // ─── Swap ───────────────────────────────────────────────────────────────
  {
    key: 'swap.effectiveDelayDays',
    name: 'Swap Effective Delay (days)',
    description:
      'Number of days a swap waits before taking effect (0 = immediate).',
    category: 'swap',
    type: 'number',
    defaultValue: '0',
  },
  {
    key: 'swap.maxActivePerUser',
    name: 'Max Active Swaps Per User',
    description: 'Maximum number of pending swaps a user can have at once.',
    category: 'swap',
    type: 'number',
    defaultValue: '5',
  },

  // ─── Wallet ─────────────────────────────────────────────────────────────
  {
    key: 'wallet.minBalance',
    name: 'Minimum Wallet Balance',
    description: 'Floor below which a wallet is considered depleted.',
    category: 'wallet',
    type: 'number',
    defaultValue: '0',
  },
  {
    key: 'wallet.reconciliationIntervalMs',
    name: 'Reconciliation Interval (ms)',
    description:
      'How often the reconciliation worker compares local ledger to provider balance.',
    category: 'wallet',
    type: 'number',
    defaultValue: '900000',
  },

  // ─── Notification ───────────────────────────────────────────────────────
  {
    key: 'notification.maxPerHour',
    name: 'Max Notifications Per Hour',
    description: 'Per-user hourly cap on notifications (anti-spam).',
    category: 'notification',
    type: 'number',
    defaultValue: '20',
  },
  {
    key: 'notification.maxPerDay',
    name: 'Max Notifications Per Day',
    description: 'Per-user daily cap on notifications (anti-spam).',
    category: 'notification',
    type: 'number',
    defaultValue: '100',
  },

  // ─── Moderation ─────────────────────────────────────────────────────────
  {
    key: 'moderation.reportThreshold',
    name: 'Report Threshold for Auto-Hide',
    description:
      'Number of reports after which a piece of content is auto-hidden.',
    category: 'moderation',
    type: 'number',
    defaultValue: '3',
  },
  {
    key: 'moderation.autoLockReports',
    name: 'Auto-Lock After Reports',
    description:
      'Number of reports after which an account is auto-locked pending review.',
    category: 'moderation',
    type: 'number',
    defaultValue: '5',
  },
] as const

/**
 * Convenience: build a lookup map of `key → PolicyDefinition` for fast
 * admin validation.
 */
export function getDefaultPolicyMap(): Map<string, PolicyDefinition> {
  const map = new Map<string, PolicyDefinition>()
  for (const def of DEFAULT_POLICIES) {
    map.set(def.key, def)
  }
  return map
}
