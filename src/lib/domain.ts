import { db } from './db'
import type { VerificationBadge, VerificationCategory } from './types'

// In this demo there is no auth; the "current user" is the seeded Alex Hart.
export async function getCurrentUser() {
  const me = await db.user.findFirst({
    where: { email: 'you@coterie.app' },
  })
  if (!me) throw new Error('Current user not found. Run the seed.')
  return me
}

export async function getCurrentUserId() {
  const me = await getCurrentUser()
  return me.id
}

// Haversine distance in km
export function distanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
) {
  const R = 6371
  const dLat = ((lat2 - lat1) * Math.PI) / 180
  const dLng = ((lng2 - lng1) * Math.PI) / 180
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

export const VERIFICATION_META: Record<
  VerificationCategory,
  { label: string; icon: string; description: string }
> = {
  std: { label: 'STD Status', icon: 'shield-plus', description: 'Performed through partner laboratories. Medical reports stay private — only status is shown.' },
  height: { label: 'Height', icon: 'ruler', description: 'Verified by platform agents in person.' },
  weight: { label: 'Weight', icon: 'scale', description: 'Verified by platform agents in person.' },
  photography: { label: 'Pro Photography', icon: 'camera', description: 'Standardized photographs captured by partner photographers.' },
  video: { label: 'Profile Video', icon: 'video', description: 'Profile video created by partner videographers.' },
  appearance: { label: 'Appearance Rating', icon: 'sparkles', description: 'Standardized scoring by platform agents. Separate scales for male & female profiles.' },
}

export async function loadVerifications(userId: string): Promise<VerificationBadge[]> {
  const rows = await db.verificationBadge.findMany({ where: { userId } })
  return rows.map((v) => ({
    category: v.category as VerificationCategory,
    status: v.status as VerificationBadge['status'],
    value: v.value,
    provider: v.provider,
    issuedAt: v.issuedAt ? v.issuedAt.toISOString() : null,
    expiresAt: v.expiresAt ? v.expiresAt.toISOString() : null,
  }))
}

export function fmtMoney(n: number, currency = 'tUSD') {
  const symbol =
    currency === 'tGHS' ? '₵' : currency === 'tNGN' ? '₦' : currency === 'tKES' ? 'KSh' : currency === 'tEUR' ? '€' : '$'
  return `${symbol}${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

export function fmtCompact(n: number) {
  if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k'
  return n.toString()
}

export function timeAgo(iso: string) {
  const d = new Date(iso).getTime()
  const diff = Date.now() - d
  const min = Math.floor(diff / 60000)
  if (min < 1) return 'just now'
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  if (hr < 24) return `${hr}h ago`
  const day = Math.floor(hr / 24)
  if (day < 30) return `${day}d ago`
  return new Date(iso).toLocaleDateString()
}

export function daysLeft(iso: string) {
  const diff = new Date(iso).getTime() - Date.now()
  return Math.max(0, Math.ceil(diff / 86400000))
}
