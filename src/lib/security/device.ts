/**
 * Device fingerprinting + session security.
 *
 * `computeFingerprint` derives a stable per-device hash from the request's
 * user-agent, accepted-language, and /24 IP prefix. This is intentionally
 * coarse — it identifies a device+network combo, not a person.
 *
 * `recordDevice` upserts a `Device` row on every sign-in so the user can
 * review their active devices.
 *
 * `revokeDevice` / `revokeAllSessions` implement "log out everywhere" +
 * per-device revocation by marking the matching `Session` rows as revoked.
 *
 * Server-only. No routes. No tests.
 */

import { db } from '@/lib/db'
import { sha256 } from '@/lib/crypto'
import { NotFoundError } from '@/lib/api/errors'

// ─────────────────────────────────────────────────────────────────────────────
// computeFingerprint
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Derive a device fingerprint from the request headers. sha256 of
 * `userAgent | accepted-language | /24-ip-prefix`. The IP prefix is
 * intentionally coarse (/24 for IPv4) so the fingerprint stays stable
 * across minor DHCP reassignments within the same network.
 */
export function computeFingerprint(req: Request): string {
  const ua = req.headers.get('user-agent') || ''
  const lang =
    req.headers.get('accepted-language') ||
    req.headers.get('accept-language') ||
    ''
  const xff = req.headers.get('x-forwarded-for')
  const rawIp = xff
    ? xff.split(',')[0]!.trim()
    : req.headers.get('x-real-ip') || ''
  const ipPrefix = extractIpPrefix(rawIp)
  return sha256(`${ua}|${lang}|${ipPrefix}`)
}

function extractIpPrefix(ip: string): string {
  if (!ip) return ''
  // IPv4: keep first 3 octets (/24).
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})/)
  if (v4) {
    return `${v4[1]}.${v4[2]}.${v4[3]}.0/24`
  }
  // IPv6: keep first 4 groups (/64).
  const v6 = ip.split(':').slice(0, 4).join(':')
  return v6 ? `${v6}::/64` : ip
}

// ─────────────────────────────────────────────────────────────────────────────
// recordDevice
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Upsert a Device row for the given user+fingerprint. Updates `lastSeenAt`
 * (and optionally label/platform) on existing rows; creates with
 * `trusted=false` on first sighting.
 */
export async function recordDevice(
  userId: string,
  fingerprint: string,
  label?: string,
  platform?: string,
) {
  return db.device.upsert({
    where: { userId_fingerprint: { userId, fingerprint } },
    create: {
      userId,
      fingerprint,
      label: label ?? null,
      platform: platform ?? 'web',
      trusted: false,
    },
    update: {
      lastSeenAt: new Date(),
      ...(label !== undefined ? { label } : {}),
      ...(platform !== undefined ? { platform } : {}),
    },
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// listDevices
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Return all devices for a user, newest-first, for the device-management UI.
 */
export async function listDevices(userId: string) {
  return db.device.findMany({
    where: { userId },
    orderBy: { lastSeenAt: 'desc' },
  })
}

// ─────────────────────────────────────────────────────────────────────────────
// revokeDevice
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Mark a device as untrusted and revoke all non-expired sessions linked to
 * it. Throws `NotFoundError` if the device doesn't belong to `userId`.
 */
export async function revokeDevice(deviceId: string, userId: string) {
  const device = await db.device.findUnique({ where: { id: deviceId } })
  if (!device || device.userId !== userId) {
    throw new NotFoundError('Device', deviceId)
  }

  await db.device.update({
    where: { id: deviceId },
    data: { trusted: false },
  })

  // Revoke sessions linked to this device (Session.deviceId is the link).
  // Sessions without a deviceId are left alone — they predate device tracking.
  await db.session.updateMany({
    where: {
      userId,
      deviceId,
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  })

  return { revoked: true, deviceId }
}

// ─────────────────────────────────────────────────────────────────────────────
// revokeAllSessions
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Revoke every non-expired session for a user ("log out everywhere"),
 * optionally preserving the session identified by `exceptSessionToken`
 * (the current caller's session).
 */
export async function revokeAllSessions(
  userId: string,
  exceptSessionToken?: string,
) {
  const result = await db.session.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(exceptSessionToken
        ? { NOT: { sessionToken: exceptSessionToken } }
        : {}),
    },
    data: { revokedAt: new Date() },
  })

  return { revoked: result.count }
}
