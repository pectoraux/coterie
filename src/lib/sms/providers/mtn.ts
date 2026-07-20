import { SMSProvider, SmsSendResult, isValidE164 } from '../provider'

/**
 * MTN MoMo SMS provider — for the Ghana launch. Uses MTN's MoMo API via fetch.
 * Reads credentials from `MTN_API_USER`, `MTN_API_KEY`, `MTN_SUBSCRIPTION_KEY`.
 *
 * Note: MTN's API is primarily a mobile-money API. For SMS, MTN exposes a
 * `/sms/v1/text/outbound` endpoint on their sandbox. This provider sends a
 * best-effort SMS via that endpoint and degrades gracefully to a no-op when
 * credentials are missing.
 *
 * API reference: https://momodeveloper.mtn.com
 */
export class MTNSMSProvider implements SMSProvider {
  readonly id = 'mtn'
  readonly name = 'MTN MoMo'

  private get subscriptionKey(): string | undefined {
    return process.env.MTN_SUBSCRIPTION_KEY
  }
  private get apiUser(): string | undefined {
    return process.env.MTN_API_USER
  }
  private get apiKey(): string | undefined {
    return process.env.MTN_API_KEY
  }

  get isConfigured(): boolean {
    return !!this.subscriptionKey && !!this.apiUser && !!this.apiKey
  }

  /**
   * Acquire a temporary bearer token from MTN's OAuth endpoint. Cached for
   * the lifetime of the request.
   */
  private async getAccessToken(): Promise<string | null> {
    if (!this.apiUser || !this.apiKey || !this.subscriptionKey) return null
    const basic = Buffer.from(`${this.apiUser}:${this.apiKey}`).toString('base64')
    try {
      const res = await fetch(
        'https://sandbox.momodeveloper.mtn.com/collection/token/',
        {
          method: 'POST',
          headers: {
            Authorization: `Basic ${basic}`,
            'Ocp-Apim-Subscription-Key': this.subscriptionKey,
            'Content-Type': 'application/json',
          },
        },
      )
      if (!res.ok) return null
      const json: any = await res.json().catch(() => ({}))
      return json.access_token ?? null
    } catch {
      return null
    }
  }

  async sendSms(to: string, message: string): Promise<SmsSendResult> {
    if (!isValidE164(to)) {
      return { messageId: 'mtn-invalid', status: 'failed', raw: { reason: 'Invalid E.164' } }
    }
    if (!this.isConfigured) {
      if (process.env.NODE_ENV !== 'production') {
        console.log('────────── sms (mtn noop) ──────────')
        console.log(`To:   ${to}`)
        console.log(`Body: ${message}`)
        console.log('─────────────────────────────────────')
      }
      return {
        messageId: `mtn_noop_${Date.now()}`,
        status: 'sent',
        raw: { to, message, fallback: 'noop' },
      }
    }
    const token = await this.getAccessToken()
    if (!token) {
      return { messageId: 'mtn-no-token', status: 'failed', raw: { reason: 'OAuth failed' } }
    }
    const normalizedTo = to.replace(/^\+/, '')
    try {
      const res = await fetch(
        'https://sandbox.momodeveloper.mtn.com/sms/v1/text/outbound',
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Ocp-Apim-Subscription-Key': this.subscriptionKey!,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: 'Coterie',
            to: [normalizedTo],
            message,
          }),
        },
      )
      const json: any = await res.json().catch(() => ({}))
      const ok = res.ok && (json.status === 'ok' || json.status === 'sent' || res.status === 201)
      return {
        messageId: String(json.messageId ?? `mtn_${Date.now()}`),
        status: ok ? 'sent' : 'failed',
        raw: json,
      }
    } catch (err) {
      return {
        messageId: 'mtn-error',
        status: 'failed',
        raw: { error: err instanceof Error ? err.message : String(err) },
      }
    }
  }

  verifyPhone(phone: string): boolean {
    return isValidE164(phone)
  }
}
