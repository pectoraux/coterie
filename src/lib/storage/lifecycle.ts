/**
 * Storage lifecycle policies.
 *
 * Identifies objects that should transition to cheaper storage tiers
 * or be deleted entirely, based on age + prefix rules.
 *
 * The ACTUAL transitions are configured on the storage provider's
 * console (S3 Lifecycle Rules, GCS Object Lifecycle Management, Azure
 * Blob Storage lifecycle management). This module is a **scanner**
 * that walks the bucket + reports candidates, so operators can:
 *  - audit what would be transitioned/deleted before configuring a rule
 *  - catch mis-configured rules (e.g. a rule that would delete a
 *    still-needed object)
 *  - generate a CSV report for compliance audits
 *
 * Run as a script:
 *
 *   bun run scripts/lifecycle-scan.ts
 *
 * Or call from the admin tooling:
 *
 *   const candidates = await applyLifecyclePolicies({ dryRun: true })
 *
 * Server-only.
 */

import { getStorageProvider } from './registry'
import type { ListItem } from './provider'

export interface LifecycleRule {
  /** Human-readable name for the rule. */
  name: string
  /** Key prefix this rule applies to (e.g. `verification/`). */
  prefix: string
  /** Age in days after which the object becomes a candidate. */
  ageDays: number
  /** Action to take — `transition` (to cheaper tier) or `delete`. */
  action: 'transition' | 'delete'
  /** For `transition`: target storage class. Provider-specific. */
  targetStorageClass?: string
  /**
   * Optional — only apply to objects larger than this (bytes). Useful
   * for "transition only large videos" rules.
   */
  minSizeBytes?: number
}

/**
 * Default catalog. Mirror these on the storage provider's console.
 *
 * The retention periods come from the data-retention policy (see
 * `docs/COMPLIANCE.md`). Don't change them here without coordinating
 * with the DPO + the storage provider's lifecycle rules.
 */
export const DEFAULT_LIFECYCLE_RULES: readonly LifecycleRule[] = [
  {
    name: 'verification-evidence-to-archive',
    prefix: 'verification/',
    ageDays: 90,
    action: 'transition',
    targetStorageClass: 'GLACIER' in {} ? 'GLACIER' : 'glacier', // S3
    // GCS: 'NEARLINE' / 'COLDLINE' / 'ARCHIVE'.
    // Azure: 'Cool' / 'Archive'.
  },
  {
    name: 'verification-evidence-expire',
    prefix: 'verification/',
    ageDays: 365,
    action: 'delete',
  },
  {
    name: 'chat-attachments-expire',
    prefix: 'chat/',
    ageDays: 180,
    action: 'delete',
  },
  {
    name: 'media-thumbnails-expire',
    prefix: 'profiles/',
    ageDays: 730,
    action: 'transition',
    targetStorageClass: 'STANDARD_IA',
    minSizeBytes: 1024 * 1024, // only transition files > 1 MB
  },
]

export interface LifecycleCandidate {
  rule: LifecycleRule
  item: ListItem
  ageDays: number
}

export interface LifecycleScanResult {
  candidates: LifecycleCandidate[]
  scanned: number
  rulesApplied: number
  scannedAt: string
  dryRun: boolean
}

/**
 * Walk the storage bucket, identify objects matching the lifecycle
 * rules, and (optionally) act on them.
 *
 * `dryRun: true` (default) only reports — no deletes/transitions.
 * `dryRun: false` actually deletes objects matching `delete` rules.
 * `transition` actions are NEVER applied by this function — they
 * must be configured on the storage provider's console (the scanner
 * only reports what would be transitioned).
 *
 * Use this to:
 *  - Run a nightly audit (dryRun: true) + alert if the candidate
 *    count exceeds a threshold (indicates the provider's lifecycle
 *    rules aren't firing).
 *  - Manually purge a prefix (dryRun: false) in response to a
 *    GDPR/CCPA deletion request.
 */
export async function applyLifecyclePolicies(opts: {
  rules?: readonly LifecycleRule[]
  dryRun?: boolean
  prefix?: string
  limit?: number
} = {}): Promise<LifecycleScanResult> {
  const rules = opts.rules ?? DEFAULT_LIFECYCLE_RULES
  const dryRun = opts.dryRun ?? true
  const storage = getStorageProvider()
  if (!storage.listDetails) {
    return {
      candidates: [],
      scanned: 0,
      rulesApplied: 0,
      scannedAt: new Date().toISOString(),
      dryRun,
    }
  }

  const candidates: LifecycleCandidate[] = []
  const now = Date.now()
  let scanned = 0
  const limit = opts.limit ?? 10_000

  // Walk each rule's prefix separately (so we can apply different
  // rules to different prefixes — e.g. verification/ vs chat/).
  const prefixes = opts.prefix
    ? [opts.prefix]
    : Array.from(new Set(rules.map((r) => r.prefix)))

  for (const prefix of prefixes) {
    let cursor: string | undefined
    do {
      const page = await storage.listDetails!(prefix, { limit: 1000, cursor })
      scanned += page.items.length
      for (const item of page.items) {
        const ageDays = (now - item.lastModified.getTime()) / 86_400_000
        for (const rule of rules) {
          if (!item.key.startsWith(rule.prefix)) continue
          if (ageDays < rule.ageDays) continue
          if (rule.minSizeBytes && item.size < rule.minSizeBytes) continue
          candidates.push({ rule, item, ageDays: Math.floor(ageDays) })

          // Act on delete rules (transition rules are reported only).
          if (!dryRun && rule.action === 'delete') {
            try {
              await storage.delete(item.key)
            } catch {
              // best-effort — log + continue
            }
          }
          break // a single object matches at most one rule per prefix
        }
      }
      cursor = page.nextCursor
    } while (cursor && scanned < limit)
  }

  return {
    candidates,
    scanned,
    rulesApplied: rules.length,
    scannedAt: new Date().toISOString(),
    dryRun,
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Reference: storage-provider-side lifecycle configuration
// ─────────────────────────────────────────────────────────────────────────────
//
// S3 (apply via `aws s3api put-bucket-lifecycle-configuration`):
//
//   {
//     "Rules": [
//       {
//         "ID": "verification-evidence-to-glacier",
//         "Status": "Enabled",
//         "Filter": { "Prefix": "verification/" },
//         "Transitions": [
//           { "Days": 90, "StorageClass": "GLACIER" }
//         ],
//         "Expiration": { "Days": 365 }
//       },
//       {
//         "ID": "chat-attachments-expire",
//         "Status": "Enabled",
//         "Filter": { "Prefix": "chat/" },
//         "Expiration": { "Days": 180 }
//       }
//     ]
//   }
//
// GCS (apply via `gsutil lifecycle set`):
//
//   {
//     "lifecycle": {
//       "rule": [
//         {
//           "action": { "type": "SetStorageClass", "storageClass": "ARCHIVE" },
//           "condition": { "age": 90, "matchesPrefix": ["verification/"] }
//         },
//         {
//           "action": { "type": "Delete" },
//           "condition": { "age": 365, "matchesPrefix": ["verification/"] }
//         }
//       ]
//     }
//   }
//
// Azure Blob Storage (apply via `az storage account management-policy create`):
//
//   {
//     "rules": [
//       {
//         "name": "verification-to-archive",
//         "enabled": true,
//         "type": "Lifecycle",
//         "definition": {
//           "filters": { "blobTypes": ["blockBlob"], "prefixMatch": ["verification/"] },
//           "actions": {
//             "baseBlob": {
//               "tierToArchive": { "daysAfterModificationGreaterThan": 90 },
//               "delete": { "daysAfterModificationGreaterThan": 365 }
//             }
//           }
//         }
//       }
//     ]
//   }
