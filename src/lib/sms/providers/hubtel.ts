import { SMSProvider, SmsSendResult, isValidE164 } from '../provider'

/**
 * Hubtel SMS provider — Ghana's primary SMS gateway. Uses Hubtel's REST API
 * via fetch (no SDK needed). Reads credentials from `HUBTEL_CLIENT_ID`,
 * `HUBTEL_CLIENT_SECRET`, `HUBTEL_SENDER_ID`.
 *
 * API reference: https://developers.hubtel.com/index.html
 * Endpoint: https://api.hubtel.com/v1/messages/send
 */
export class HubtelSMSProvider implements SMSProvider {
  readonly id = 'hubtel'
  readonly name = 'Hubtel'

  get isConfigured(): boolean {
    return (
      !!process.env.HUBTEL_CLIENT_ID &&
      !!process.env.HUBTEL_CLIENT_SECRET &&
      !!process.env.HUBTEL_SENDER_ID
    )
  }

  async sendSms(to: string, message: string): Promise<SmsSendResult> {
    if (!isValidE164(to)) {
      return { messageId: 'hubtel-invalid', status: 'failed', raw: { reason: 'Invalid E.164' } }
    }
    if (!this.isConfigured) {
      if (process.env.NODE_ENV !== 'production') {
        console.log('────────── sms (hubtel noop) ──────────')
        console.log(`To:   ${to}`)
        console.log(`Body: ${message}`)
        console.log('─────────────────────────────────────────')
      }
      return {
        messageId: `hubtel_noop_${Date.now()}`,
        status: 'sent',
        raw: { to, message, fallback: 'noop' },
      }
    }
    const clientId = process.env.HUBTEL_CLIENT_ID!
    const clientSecret = process.env.HUBTEL_CLIENT_SECRET!
    const senderId = process.env.HUBTEL_SENDER_ID!
    // Strip the leading + — Hubtel expects the local-ish international format
    // without the + sign (e.g. 233244000000).
    const normalizedTo = to.replace(/^\+/, '')
    const basic = Buffer.from(`${clientId}:${clientSecret}`).toString('base64')
    try {
      const url = `https://api.hubtel.com/v1/messages/send?From=${encodeURIComponent(
        senderId,
      )}&To=${encodeURIComponent(normalizedTo)}&Content=${encodeURIComponent(message)}&RegisteredDelivery=true`
      const res = await fetch(url, {
        method: 'GET',
        headers: {
          Authorization: `Basic ${basic}`,
          Accept: 'application/json',
        },
      })
      const json: any = await res.json().catch(() => ({}))
      const ok = res.ok && (json.Status === 0 || json.status === 'success' || !!json.MessageId)
      return {
        messageId: String(json.MessageId ?? json.messageId ?? `hubtel_${Date.now()}`),
        status: ok ? 'sent' : 'failed',
        raw: json,
      }
    } catch (err) {
      return {
        messageId: 'hubtel-error',
        status: 'failed',
        raw: { error: err instanceof Error ? err.message : String(err) },
      }
    }
  }

  verifyPhone(phone: string): boolean {
    return isValidE164(phone)
  }
}
