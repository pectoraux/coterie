import Twilio from 'twilio'
import { SMSProvider, SmsSendResult, isValidE164 } from '../provider'

/**
 * Twilio SMS provider — used for global SMS delivery. Reads credentials from
 * `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER`. Falls back
 * to no-op behavior (logging) when credentials are missing — so the app
 * boots without crashing in environments where SMS is intentionally disabled.
 */
export class TwilioSMSProvider implements SMSProvider {
  readonly id = 'twilio'
  readonly name = 'Twilio'

  private client: Twilio.Twilio | null = null
  private fromNumber: string | null = null

  constructor() {
    const sid = process.env.TWILIO_ACCOUNT_SID
    const token = process.env.TWILIO_AUTH_TOKEN
    const from = process.env.TWILIO_PHONE_NUMBER
    if (sid && token && from) {
      try {
        this.client = new Twilio(sid, token)
        this.fromNumber = from
      } catch {
        this.client = null
      }
    }
  }

  get isConfigured(): boolean {
    return this.client !== null && this.fromNumber !== null
  }

  async sendSms(to: string, message: string): Promise<SmsSendResult> {
    if (!isValidE164(to)) {
      return { messageId: 'twilio-invalid', status: 'failed', raw: { reason: 'Invalid E.164' } }
    }
    if (!this.client || !this.fromNumber) {
      // Not configured — fall back to logging.
      if (process.env.NODE_ENV !== 'production') {
        console.log('────────── sms (twilio noop) ──────────')
        console.log(`To:   ${to}`)
        console.log(`Body: ${message}`)
        console.log('────────────────────────────────────────')
      }
      return {
        messageId: `twilio_noop_${Date.now()}`,
        status: 'sent',
        raw: { to, message, fallback: 'noop' },
      }
    }
    try {
      const result = await this.client.messages.create({
        body: message,
        from: this.fromNumber,
        to,
      })
      const failed = result.status === 'failed' || result.status === 'undelivered'
      return {
        messageId: result.sid,
        status: failed ? 'failed' : 'sent',
        raw: { status: result.status, errorCode: result.errorCode, errorMessage: result.errorMessage },
      }
    } catch (err) {
      return {
        messageId: 'twilio-error',
        status: 'failed',
        raw: { error: err instanceof Error ? err.message : String(err) },
      }
    }
  }

  verifyPhone(phone: string): boolean {
    return isValidE164(phone)
  }
}
