/**
 * Email service (M2–M3).
 *
 * Wraps `nodemailer` SMTP transport. When `SMTP_HOST` is unset (dev / test),
 * `sendEmail` resolves to a no-op that logs the message — so flows that
 * depend on email (registration, password reset, magic link) keep working
 * end-to-end without real SMTP credentials.
 *
 * `devUrl` is exposed so dev flows can render a "click here" link in the UI.
 *
 * Server-only.
 */

import nodemailer from 'nodemailer'

export interface EmailMessage {
  to: string
  subject: string
  text: string
  html?: string
  /** Override the From: header (defaults to `EMAIL_FROM`). */
  from?: string
}

export interface EmailSendResult {
  accepted: boolean
  messageId?: string
  /** Provider raw response (for debugging). */
  raw?: unknown
}

let cachedTransport: nodemailer.Transporter | null = null
let cachedDsn: string | null = null

function getTransport(): nodemailer.Transporter | null {
  const host = process.env.SMTP_HOST
  if (!host) return null
  const dsn = `${host}:${process.env.SMTP_PORT || '587'}:${process.env.SMTP_USER || ''}`
  if (cachedTransport && cachedDsn === dsn) return cachedTransport
  const port = parseInt(process.env.SMTP_PORT || '587', 10)
  const secure = process.env.SMTP_SECURE === 'true' || port === 465
  try {
    cachedTransport = nodemailer.createTransport({
      host,
      port,
      secure,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD || '' }
        : undefined,
    })
    cachedDsn = dsn
    return cachedTransport
  } catch {
    return null
  }
}

export function isEmailConfigured(): boolean {
  return !!process.env.SMTP_HOST
}

export function defaultFrom(): string {
  return process.env.EMAIL_FROM || 'Coterie <no-reply@coterie.app>'
}

/**
 * Send an email. When SMTP is not configured, logs the message in dev and
 * returns `{ accepted: true }` so the caller's flow proceeds. In production
 * without SMTP, returns `{ accepted: false }`.
 */
export async function sendEmail(msg: EmailMessage): Promise<EmailSendResult> {
  const transport = getTransport()
  if (!transport) {
    if (process.env.NODE_ENV !== 'production') {
      console.log('────────── email (dev log) ──────────')
      console.log(`To:      ${msg.to}`)
      console.log(`Subject: ${msg.subject}`)
      console.log(`Body:    ${msg.text}`)
      console.log('──────────────────────────────────────')
    }
    return {
      accepted: process.env.NODE_ENV !== 'production',
      raw: { to: msg.to, subject: msg.subject, body: msg.text, fallback: 'log' },
    }
  }
  try {
    const info = await transport.sendMail({
      from: msg.from ?? defaultFrom(),
      to: msg.to,
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    })
    return { accepted: true, messageId: info.messageId, raw: info }
  } catch (err) {
    console.error('[email] sendMail failed:', err)
    return {
      accepted: false,
      raw: { error: err instanceof Error ? err.message : String(err) },
    }
  }
}

/** Build a canonical app URL (no trailing slash). Defaults to localhost:3000 in dev. */
export function appBaseUrl(): string {
  return (process.env.NEXTAUTH_URL || 'http://localhost:3000').replace(/\/$/, '')
}
