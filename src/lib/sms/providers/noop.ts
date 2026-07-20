import { SMSProvider, SmsSendResult, isValidE164 } from '../provider'

/**
 * No-op SMS provider — the dev / test fallback. Logs the message instead of
 * sending anything. Selected by default (SMS_PROVIDER=noop or unset).
 */
export class NoopSMSProvider implements SMSProvider {
  readonly id = 'noop'
  readonly name = 'Noop (dev log)'
  readonly isConfigured = true

  async sendSms(to: string, message: string): Promise<SmsSendResult> {
    if (!isValidE164(to)) {
      return { messageId: 'noop-invalid', status: 'failed', raw: { reason: 'Invalid E.164' } }
    }
    // In dev we surface the OTP so the developer can copy-paste it.
    if (process.env.NODE_ENV !== 'production') {
      console.log('────────── sms (noop) ──────────')
      console.log(`To:   ${to}`)
      console.log(`Body: ${message}`)
      console.log('─────────────────────────────────')
    }
    return {
      messageId: `noop_${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
      status: 'sent',
      raw: { to, message },
    }
  }

  verifyPhone(phone: string): boolean {
    return isValidE164(phone)
  }
}
