/**
 * SMS provider abstraction (M2/M3).
 *
 * `getSMSProvider()` returns the configured `SMSProvider` implementation:
 *   - `noop` (default) — logs messages; safe for dev / test
 *   - `twilio` — global; uses the `twilio` npm package
 *   - `hubtel` — Ghana launch; REST API via fetch
 *   - `mtn`    — Ghana launch; MoMo API via fetch
 *
 * All providers degrade to a no-op when their credentials are missing, so
 * the app boots even when SMS is intentionally disabled.
 *
 * Server-only.
 */

export type { SMSProvider, SmsSendResult } from './provider'
export { isValidE164 } from './provider'
export { NoopSMSProvider } from './providers/noop'
export { TwilioSMSProvider } from './providers/twilio'
export { HubtelSMSProvider } from './providers/hubtel'
export { MTNSMSProvider } from './providers/mtn'
export { getSMSProvider, resetSMSProvider } from './registry'
