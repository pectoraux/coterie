/**
 * SMS provider abstraction.
 *
 * Each provider implements `sendSms(to, message)` and `verifyPhone(phone)`.
 * The active provider is selected at runtime via the `SMS_PROVIDER` env var
 * (twilio | hubtel | mtn | noop). The default is `noop` — which logs the
 * message — so dev / test environments work without real credentials.
 *
 * Server-only. No client imports.
 */

export interface SmsSendResult {
  messageId: string
  status: 'sent' | 'failed'
  /** Provider-specific raw response (for debugging). */
  raw?: unknown
}

export interface SMSProvider {
  /** Provider id — matches the `SMS_PROVIDER` env value. */
  readonly id: string
  /** Human-readable name (for audit logs / settings UI). */
  readonly name: string
  /** True when the provider has all required env credentials configured. */
  readonly isConfigured: boolean
  /** Send an SMS message. `to` must be E.164 (e.g. +23324...). */
  sendSms(to: string, message: string): Promise<SmsSendResult>
  /** Validate a phone number format. Returns true if it looks like E.164. */
  verifyPhone(phone: string): boolean
}

const E164_RE = /^\+[1-9]\d{6,14}$/

/**
 * Validate that a phone number is E.164-compliant (e.g. +233244000000).
 * Used by every provider as the canonical pre-flight check.
 */
export function isValidE164(phone: string): boolean {
  return E164_RE.test(phone.trim())
}
