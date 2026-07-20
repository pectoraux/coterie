import { createHash, randomBytes, randomUUID, timingSafeEqual, createHmac, scryptSync } from 'crypto'

// Re-export so callers can `import { randomBytes } from '@/lib/crypto'` rather
// than reaching into Node's `crypto` module directly.
export { randomBytes }

/** SHA-256 hex digest */
export function sha256(s: string): string {
  return createHash('sha256').update(s).digest('hex')
}

/** Random idempotency key */
export function newIdempotencyKey(prefix = 'key'): string {
  return `${prefix}_${randomUUID().replace(/-/g, '')}`
}

/** Random correlation id */
export function newCorrelationId(): string {
  return randomUUID()
}

/** Random request id */
export function newRequestId(): string {
  return `req_${randomBytes(8).toString('hex')}`
}

/** Constant-time string comparison (for tokens) */
export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a)
  const bb = Buffer.from(b)
  if (ab.length !== bb.length) return false
  return timingSafeEqual(ab, bb)
}

/**
 * Password hashing. Uses Node's built-in scrypt (no external dep).
 * Format: `scrypt$<saltHex>$<hashHex>`
 */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16).toString('hex')
  const derived = scryptSync(password, salt, 64)
  return `scrypt$${salt}$${derived.toString('hex')}`
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  if (!stored || !stored.startsWith('scrypt$')) return false
  const [, salt, hashHex] = stored.split('$')
  try {
    const derived = scryptSync(password, salt, 64)
    return safeEqual(derived.toString('hex'), hashHex)
  } catch {
    return false
  }
}

/** Produce a deterministic content hash for evidence tamper detection */
export function contentHash(buf: Buffer | string): string {
  return sha256(typeof buf === 'string' ? buf : buf.toString('base64'))
}

/** Sign a meeting proof (HMAC-style deterministic signature for demo) */
export function signProof(payload: string, secret: string): string {
  return '0x' + createHmac('sha256', secret).update(payload).digest('hex')
}

export function shortHash(input: string, len = 10): string {
  return sha256(input).slice(0, len)
}
