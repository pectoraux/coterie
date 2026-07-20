/**
 * MFA / TOTP helpers (M4).
 *
 * Wraps `otplib` (v13) for TOTP secret + token generation/verification.
 * Backup codes are 8-char alphanumerics hashed with sha256 before storage.
 *
 * Server-only.
 */

import {
  generateSecret as otplibGenerateSecret,
  generateSync as otplibGenerateSync,
  verifySync as otplibVerifySync,
  generateURI as otplibGenerateURI,
} from 'otplib'
import { randomBytes, createHash } from 'crypto'

const APP_NAME = 'Coterie'

/**
 * Generate a new TOTP secret (base32-encoded, 20 bytes / 32 chars).
 */
export function generateSecret(): string {
  return otplibGenerateSecret()
}

/**
 * Build an `otpauth://` URL suitable for QR-code rendering.
 * Most authenticator apps (Google Authenticator, Authy, 1Password) accept
 * this URL via QR code scan.
 */
export function generateQRCode(secret: string, email: string): string {
  return otplibGenerateURI({
    issuer: APP_NAME,
    label: email,
    secret,
  })
}

/**
 * Verify a TOTP token against the secret. Uses otplib's built-in window
 * (default ±1 step = ±30s) to absorb clock drift between the user's device
 * and the server.
 */
export function verifyToken(secret: string, token: string): boolean {
  try {
    const result = otplibVerifySync({ secret, token: token.replace(/\s+/g, '') })
    return !!result.valid
  } catch {
    return false
  }
}

/**
 * Generate a fresh 6-digit TOTP token (used for testing — never exposed to
 * the client in prod).
 */
export function generateToken(secret: string): string {
  return otplibGenerateSync({ secret })
}

const BACKUP_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // no I, O, 0, 1
const BACKUP_LEN = 8

/**
 * Generate `count` single-use backup codes (default 10). Each code is an
 * 8-char alphanumeric (no ambiguous chars).
 */
export function generateBackupCodes(count = 10): string[] {
  const codes: string[] = []
  const bytes = randomBytes(count * BACKUP_LEN)
  for (let i = 0; i < count; i++) {
    let code = ''
    for (let j = 0; j < BACKUP_LEN; j++) {
      const byte = bytes[i * BACKUP_LEN + j]!
      code += BACKUP_ALPHABET[byte % BACKUP_ALPHABET.length]
    }
    // Format as XXXX-XXXX for readability.
    codes.push(`${code.slice(0, 4)}-${code.slice(4)}`)
  }
  return codes
}

/**
 * Hash a backup code with sha256 for storage. The plaintext is shown to the
 * user ONCE at enrollment; we only ever store the hash.
 */
export function hashBackupCode(code: string): string {
  // Normalize: strip dashes + uppercase before hashing so the user can enter
  // the code either as "ABCD-EFGH" or "abcdefgh".
  const normalized = code.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
  return createHash('sha256').update(normalized).digest('hex')
}

/**
 * Generate a random MFA challenge token (used during login to gate the
 * session creation behind a second factor).
 */
export function generateChallenge(): string {
  return randomBytes(32).toString('hex')
}

export const MFA_WINDOW_STEPS = 1 // ±1 step (±30s) — matches otplib default
