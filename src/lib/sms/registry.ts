import type { SMSProvider } from './provider'
import { NoopSMSProvider } from './providers/noop'
import { TwilioSMSProvider } from './providers/twilio'
import { HubtelSMSProvider } from './providers/hubtel'
import { MTNSMSProvider } from './providers/mtn'

/**
 * SMS provider registry. Reads `SMS_PROVIDER` env (twilio | hubtel | mtn |
 * noop, default noop) and caches the singleton.
 *
 * Server-only.
 */

let cached: SMSProvider | null = null
let cachedKey: string | null = null

export function getSMSProvider(): SMSProvider {
  const key = (process.env.SMS_PROVIDER || 'noop').trim().toLowerCase()
  // Rebuild only when the env value flips — keeps a single instance per process.
  if (cached && cachedKey === key) return cached
  let provider: SMSProvider
  switch (key) {
    case 'twilio':
      provider = new TwilioSMSProvider()
      break
    case 'hubtel':
      provider = new HubtelSMSProvider()
      break
    case 'mtn':
      provider = new MTNSMSProvider()
      break
    case 'noop':
    default:
      provider = new NoopSMSProvider()
      break
  }
  cached = provider
  cachedKey = key
  return provider
}

/** Force a re-read of the env (used by tests). */
export function resetSMSProvider(): void {
  cached = null
  cachedKey = null
}
