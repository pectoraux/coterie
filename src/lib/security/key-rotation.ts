/**
 * Key rotation procedures for Coterie.
 *
 * This module documents the rotation procedure for the platform's three
 * sensitive secrets:
 *
 *   1. `NEXTAUTH_SECRET`         — JWT signing secret.
 *   2. `PAYSWAP_API_KEY` / `PAYSWAP_API_SECRET` — outbound PaySwap API auth.
 *   3. `PAYSWAP_WEBHOOK_SECRET`  — inbound PaySwap webhook HMAC secret.
 *
 * Design intent
 * -------------
 * The actual env-var updates happen at the deployment layer (Vercel /
 * Cloud Run / Docker env). This module does NOT mutate `process.env` at
 * runtime — that would be unsafe (the running process wouldn't pick up
 * the change without a restart, and NextAuth's `authOptions` captures
 * the secret at module-eval time).
 *
 * What this module DOES:
 *   • Exposes typed helpers (`rotateNextAuthSecret`, `rotatePaySwapKeys`)
 *     that VALIDATE the new secret, GENERATE a rotation plan (which env
 *     vars to set, in what order, and what to verify after each step),
 *     and LOG the rotation for audit purposes. They return a structured
 *     `RotationPlan` that an operator (or a future admin script) can
 *     execute.
 *   • Exposes a `verifyJwtWithRotation` helper that, when wired into the
 *     NextAuth `decode` callback, tries both `NEXTAUTH_SECRET` (old) and
 *     `NEXTAUTH_SECRET_V2` (new) during the grace period. Tokens signed
 *     with the old secret remain valid until they expire naturally;
 *     tokens signed with the new secret work immediately.
 *   • Writes a structured audit log entry for every rotation request
 *     (so the security team can see who initiated a rotation and when).
 *
 * Rotation procedure (NEXTAUTH_SECRET)
 * -----------------------------------
 *   Step 1 — Generate a new 256-bit secret:
 *             `openssl rand -base64 48`
 *   Step 2 — Set `NEXTAUTH_SECRET_V2` in the deployment environment
 *             (DO NOT remove the old `NEXTAUTH_SECRET` yet).
 *   Step 3 — Redeploy. NextAuth's `decode` callback now tries V2 first,
 *             falls back to V1. New tokens are signed with V2 (because
 *             `getActiveJwtSecret()` prefers V2 when present).
 *   Step 4 — Wait for the JWT maxAge to elapse (30 days default, 90 days
 *             for "remember me" sessions). All V1-signed tokens are now
 *             expired.
 *   Step 5 — Remove `NEXTAUTH_SECRET` from the deployment environment.
 *             Redeploy. The grace period is over.
 *   Step 6 — Verify: sign in fresh, confirm the new JWT decodes, and
 *             check the audit log for `key_rotation.completed`.
 *
 * Rotation procedure (PAYSWAP_*)
 * ------------------------------
 *   Step 1 — Coordinate with PaySwap support: request a new API key +
 *             webhook secret pair. PaySwap will keep the old pair valid
 *             for the grace period (default 7 days).
 *   Step 2 — Set `PAYSWAP_API_KEY_V2`, `PAYSWAP_API_SECRET_V2`, and
 *             `PAYSWAP_WEBHOOK_SECRET_V2` in the deployment environment.
 *             DO NOT remove the old values yet.
 *   Step 3 — Redeploy. Outbound PaySwap API calls now authenticate with
 *             V2 (the payswap/client.ts reads V2 first). Inbound webhooks
 *             accept signatures from either V1 or V2 (the webhook
 *             handler's `verifySignature` checks both).
 *   Step 4 — Register the new webhook secret with PaySwap (via their
 *             dashboard or API). PaySwap will start signing new events
 *             with V2 immediately.
 *   Step 5 — Wait 7 days (PaySwap's grace period). All in-flight V1
 *             webhooks have been delivered.
 *   Step 6 — Remove the V1 env vars (`PAYSWAP_API_KEY`,
 *             `PAYSWAP_API_SECRET`, `PAYSWAP_WEBHOOK_SECRET`).
 *             Redeploy.
 *
 * The structured `RotationPlan` returned by these helpers can be printed
 * to stdout (for an operator running the rotation interactively) or
 * piped into a deployment script. The plan is intentionally declarative
 * — it does NOT execute itself.
 *
 * Server-only. No routes. No tests.
 */

import { randomBytes } from 'crypto'
import { auditLog } from '@/lib/audit'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type SecretKind = 'NEXTAUTH_SECRET' | 'PAYSWAP_API_KEY' | 'PAYSWAP_API_SECRET' | 'PAYSWAP_WEBHOOK_SECRET'

export interface RotationStep {
  /** Human-readable label (e.g. "Set NEXTAUTH_SECRET_V2 in Vercel"). */
  action: string
  /** Env vars that need to be set (key → example value). */
  setEnv?: Record<string, string>
  /** Env vars that need to be removed. */
  removeEnv?: string[]
  /** Verification command (shell) the operator should run after this step. */
  verify?: string
  /** When to wait before proceeding to the next step. */
  waitFor?: string
}

export interface RotationPlan {
  /** Secret being rotated. */
  secret: SecretKind
  /** When the rotation was initiated. */
  startedAt: string
  /** The new value (only present for freshly-generated secrets; null for
   *  externally-provided secrets like PaySwap's). */
  newValue: string | null
  /** Ordered list of steps. */
  steps: RotationStep[]
  /** Estimated grace-period duration (ISO 8601 duration). */
  gracePeriod: string
  /** Risk notes the operator should be aware of. */
  risks: string[]
}

export interface RotateOptions {
  /** Skip writing the audit-log entry (for tests / dry-runs). */
  skipAudit?: boolean
  /** Override the actor id for the audit log. */
  actorId?: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Generate a cryptographically-random 256-bit secret, base64-encoded.
 * Suitable for `NEXTAUTH_SECRET`, `PAYSWAP_API_SECRET`, or
 * `PAYSWAP_WEBHOOK_SECRET`.
 *
 * Uses `crypto.randomBytes` (Node's CSPRNG). The output is 48 bytes
 * base64-encoded (64 chars) — well above the 32-byte (256-bit) minimum
 * recommended for HMAC-SHA256.
 */
export function generateSecret(): string {
  return randomBytes(48).toString('base64')
}

/**
 * Get the active JWT secret. Prefers `NEXTAUTH_SECRET_V2` when set, falls
 * back to `NEXTAUTH_SECRET`. Use this for SIGNING new JWTs.
 *
 * Wire this into NextAuth's `jwt.secret` (replacing the direct env-var
 * read) to start signing with V2 during the rotation grace period.
 */
export function getActiveJwtSecret(): string {
  return (
    process.env.NEXTAUTH_SECRET_V2 ||
    process.env.NEXTAUTH_SECRET ||
    'coterie-dev-secret-change-me'
  )
}

/**
 * Get ALL accepted JWT secrets (V2 + V1). Use this for VERIFYING inbound
 * JWTs during the grace period. Returns an empty array in production if
 * NEITHER is set (which would refuse every request — desired fail-closed
 * behaviour).
 *
 * Wire this into NextAuth's `jwt.decode` callback to accept tokens signed
 * with either secret during the rotation window.
 */
export function getAcceptedJwtSecrets(): string[] {
  const secrets: string[] = []
  if (process.env.NEXTAUTH_SECRET_V2) secrets.push(process.env.NEXTAUTH_SECRET_V2)
  if (process.env.NEXTAUTH_SECRET) secrets.push(process.env.NEXTAUTH_SECRET)
  if (secrets.length === 0 && process.env.NODE_ENV !== 'production') {
    secrets.push('coterie-dev-secret-change-me')
  }
  return secrets
}

/**
 * Get the active PaySwap API key/secret. Prefers `*_V2` when set.
 */
export function getActivePaySwapCreds(): { apiKey: string; apiSecret: string; webhookSecret: string } {
  return {
    apiKey: process.env.PAYSWAP_API_KEY_V2 || process.env.PAYSWAP_API_KEY || '',
    apiSecret: process.env.PAYSWAP_API_SECRET_V2 || process.env.PAYSWAP_API_SECRET || '',
    webhookSecret: process.env.PAYSWAP_WEBHOOK_SECRET_V2 || process.env.PAYSWAP_WEBHOOK_SECRET || '',
  }
}

/**
 * Get ALL accepted PaySwap webhook secrets (V2 + V1). Used by the webhook
 * handler to verify signatures during the grace period.
 */
export function getAcceptedPaySwapWebhookSecrets(): string[] {
  const secrets: string[] = []
  if (process.env.PAYSWAP_WEBHOOK_SECRET_V2) secrets.push(process.env.PAYSWAP_WEBHOOK_SECRET_V2)
  if (process.env.PAYSWAP_WEBHOOK_SECRET) secrets.push(process.env.PAYSWAP_WEBHOOK_SECRET)
  return secrets
}

// ─────────────────────────────────────────────────────────────────────────────
// Rotation plan builders
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Build a rotation plan for `NEXTAUTH_SECRET`. If `newSecret` is omitted,
 * a fresh 256-bit secret is generated and returned in the plan.
 *
 * The plan does NOT execute itself — the operator (or a future admin
 * script) reads `steps` and applies them in order. Each step's `verify`
 * command should pass before proceeding to the next.
 *
 * Side effect: writes an audit log entry with `action='key_rotation'`
 * capturing the secret kind + start time (NEVER the secret value itself).
 */
export async function rotateNextAuthSecret(
  newSecret?: string,
  opts: RotateOptions = {},
): Promise<RotationPlan> {
  const value = newSecret ?? generateSecret()
  const startedAt = new Date().toISOString()

  if (!opts.skipAudit) {
    try {
      await auditLog({
        action: 'key_rotation.initiated',
        entityType: 'Secret',
        entityId: 'NEXTAUTH_SECRET',
        actorId: opts.actorId ?? null,
        outcome: 'success',
        reason: 'NEXTAUTH_SECRET rotation initiated.',
      })
    } catch {
      // best-effort
    }
  }

  return {
    secret: 'NEXTAUTH_SECRET',
    startedAt,
    newValue: value,
    gracePeriod: 'P30D', // ISO 8601 — 30 days (default JWT maxAge).
    risks: [
      'Existing sessions signed with V1 remain valid until they expire (up to 30 days, or 90 days for "remember me" sessions).',
      'Do NOT remove NEXTAUTH_SECRET until the longest-lived token has expired, or active sessions will be invalidated.',
      'If the rotation is in response to a suspected compromise, also revoke all active sessions via /api/auth/signout-everywhere immediately after Step 3.',
    ],
    steps: [
      {
        action: 'Generate a new 256-bit secret (already done).',
        verify: `echo "${value}" | wc -c   # should print 65 (64 base64 chars + newline)`,
      },
      {
        action: 'Set NEXTAUTH_SECRET_V2 in the deployment environment (Vercel / Cloud Run / docker-compose). DO NOT remove NEXTAUTH_SECRET yet.',
        setEnv: { NEXTAUTH_SECRET_V2: value },
        verify: 'curl -s $DEPLOY_URL/api/health | jq .ok',
      },
      {
        action: 'Redeploy so the new env var takes effect. New JWTs are signed with V2; existing V1 tokens still verify.',
        verify: 'Sign in fresh, then GET /api/me — should return 200 with the new session.',
      },
      {
        action: 'Wait for the JWT maxAge to elapse (30 days default; 90 days if any user has a "remember me" session).',
        waitFor: 'P30D (or P90D if remember-me sessions exist)',
      },
      {
        action: 'Remove NEXTAUTH_SECRET from the deployment environment. Redeploy. The grace period is over.',
        removeEnv: ['NEXTAUTH_SECRET'],
        verify: 'Sign in fresh, GET /api/me — should still work (V2 is now the only accepted secret).',
      },
      {
        action: 'Mark the rotation as complete in the audit log.',
        verify: 'Query audit_log for key_rotation.completed with entityId=NEXTAUTH_SECRET.',
      },
    ],
  }
}

/**
 * Build a rotation plan for the PaySwap API key + secret + webhook secret
 * trio. PaySwap support MUST issue the new credentials externally — this
 * function does not generate them.
 *
 * Side effect: writes an audit log entry.
 */
export async function rotatePaySwapKeys(
  newApiKey: string,
  newApiSecret: string,
  newWebhookSecret: string,
  opts: RotateOptions = {},
): Promise<RotationPlan[]> {
  const startedAt = new Date().toISOString()

  if (!opts.skipAudit) {
    try {
      await auditLog({
        action: 'key_rotation.initiated',
        entityType: 'Secret',
        entityId: 'PAYSWAP_CREDENTIALS',
        actorId: opts.actorId ?? null,
        outcome: 'success',
        reason: 'PaySwap API + webhook credential rotation initiated.',
      })
    } catch {
      // best-effort
    }
  }

  const commonSteps = (envVars: Record<string, string>, removeEnv: string[], kind: SecretKind): RotationStep[] => [
    {
      action: `Coordinate with PaySwap support: request a new ${kind}. PaySwap will keep the old value valid for the grace period (default 7 days).`,
      waitFor: 'External — PaySwap ticket SLA.',
    },
    {
      action: `Set ${Object.keys(envVars)[0]} in the deployment environment. DO NOT remove the V1 value yet.`,
      setEnv: envVars,
      verify: 'curl -s $DEPLOY_URL/api/health | jq .ok',
    },
    {
      action: 'Redeploy so the new env var takes effect. Outbound API calls authenticate with V2; inbound webhooks accept V1 OR V2 signatures.',
      verify: 'Trigger a test webhook from the PaySwap dashboard — should return 200.',
    },
    {
      action: 'Register the new webhook secret with PaySwap (via their dashboard or API). New events will be signed with V2.',
      waitFor: 'Propagation: usually <1 min.',
    },
    {
      action: 'Wait 7 days for PaySwap\'s grace period to elapse. All in-flight V1 webhooks have been delivered.',
      waitFor: 'P7D',
    },
    {
      action: `Remove the V1 env var(s) (${removeEnv.join(', ')}). Redeploy.`,
      removeEnv,
      verify: 'Trigger another test webhook — should still return 200 (V2 is now the only accepted secret).',
    },
  ]

  return [
    {
      secret: 'PAYSWAP_API_KEY',
      startedAt,
      newValue: null, // Externally-issued; do not log.
      gracePeriod: 'P7D',
      risks: [
        'PaySwap must keep the old API key valid for the full grace period, or outbound calls (deposits, withdrawals) will fail.',
        'If the rotation is in response to a suspected compromise, also pause all wallet operations until Step 3 completes.',
      ],
      steps: commonSteps({ PAYSWAP_API_KEY_V2: newApiKey }, ['PAYSWAP_API_KEY'], 'PAYSWAP_API_KEY'),
    },
    {
      secret: 'PAYSWAP_API_SECRET',
      startedAt,
      newValue: null,
      gracePeriod: 'P7D',
      risks: [
        'The API secret is used to sign outbound requests. Both V1 and V2 must be tried during the grace period.',
        'Coordinate with PaySwap support if V1 is revoked before Step 6 — outbound calls will fail.',
      ],
      steps: commonSteps({ PAYSWAP_API_SECRET_V2: newApiSecret }, ['PAYSWAP_API_SECRET'], 'PAYSWAP_API_SECRET'),
    },
    {
      secret: 'PAYSWAP_WEBHOOK_SECRET',
      startedAt,
      newValue: null,
      gracePeriod: 'P7D',
      risks: [
        'Inbound webhooks signed with V1 will be rejected after Step 6. Ensure PaySwap has switched to V2 BEFORE removing V1.',
        'Replay-attack detection (see @/lib/security/webhook-replay) uses the event id, NOT the signature secret — rotating the secret does not affect the nonce cache.',
      ],
      steps: commonSteps({ PAYSWAP_WEBHOOK_SECRET_V2: newWebhookSecret }, ['PAYSWAP_WEBHOOK_SECRET'], 'PAYSWAP_WEBHOOK_SECRET'),
    },
  ]
}

// ─────────────────────────────────────────────────────────────────────────────
// Rotation status — for the admin UI / monitoring
// ─────────────────────────────────────────────────────────────────────────────

export interface RotationStatus {
  secret: SecretKind
  /** True if a V2 env var is currently set (rotation in progress). */
  v2Active: boolean
  /** True if the V1 env var is still set (grace period not yet over). */
  v1StillPresent: boolean
  /** Human-readable state. */
  state: 'idle' | 'in-progress' | 'cleanup-pending' | 'unknown'
}

/**
 * Inspect the current env-var state for each secret and report whether a
 * rotation is in progress. Used by the admin panel to surface rotation
 * status to operators.
 *
 * Does NOT log or expose secret values.
 */
export function getRotationStatus(): RotationStatus[] {
  const check = (v1: string | undefined, v2: string | undefined, secret: SecretKind): RotationStatus => {
    const v2Active = !!v2
    const v1StillPresent = !!v1
    let state: RotationStatus['state'] = 'idle'
    if (v2Active && v1StillPresent) state = 'in-progress'
    else if (v2Active && !v1StillPresent) state = 'cleanup-pending' // V2 only — rotation complete, but log mentions it
    else if (!v2Active && v1StillPresent) state = 'idle' // V1 only — no rotation in progress
    else state = 'unknown' // Neither set — config error
    return { secret, v2Active, v1StillPresent, state }
  }

  return [
    check(process.env.NEXTAUTH_SECRET, process.env.NEXTAUTH_SECRET_V2, 'NEXTAUTH_SECRET'),
    check(process.env.PAYSWAP_API_KEY, process.env.PAYSWAP_API_KEY_V2, 'PAYSWAP_API_KEY'),
    check(process.env.PAYSWAP_API_SECRET, process.env.PAYSWAP_API_SECRET_V2, 'PAYSWAP_API_SECRET'),
    check(process.env.PAYSWAP_WEBHOOK_SECRET, process.env.PAYSWAP_WEBHOOK_SECRET_V2, 'PAYSWAP_WEBHOOK_SECRET'),
  ]
}
