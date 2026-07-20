'use client'

import {
  ShieldPlus, Ruler, Scale, Camera, Video, Sparkles,
  ShieldCheck, ShieldAlert, Clock, CheckCircle2, XCircle,
  type LucideIcon,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import type { VerificationCategory, VerificationStatus } from '@/lib/types'

export const CATEGORY_ICON: Record<VerificationCategory, LucideIcon> = {
  std: ShieldPlus,
  height: Ruler,
  weight: Scale,
  photography: Camera,
  video: Video,
  appearance: Sparkles,
}

export const CATEGORY_LABEL: Record<VerificationCategory, string> = {
  std: 'STD',
  height: 'Height',
  weight: 'Weight',
  photography: 'Photo',
  video: 'Video',
  appearance: 'Appearance',
}

const STATUS_STYLE: Record<VerificationStatus, { cls: string; icon: LucideIcon; label: string }> = {
  verified: { cls: 'text-emerald-500 bg-emerald-500/10 border-emerald-500/20', icon: CheckCircle2, label: 'Verified' },
  pending: { cls: 'text-amber-500 bg-amber-500/10 border-amber-500/20', icon: Clock, label: 'Pending' },
  expired: { cls: 'text-rose-500 bg-rose-500/10 border-rose-500/20', icon: ShieldAlert, label: 'Expired' },
  rejected: { cls: 'text-rose-500 bg-rose-500/10 border-rose-500/20', icon: XCircle, label: 'Rejected' },
}

export function VerificationChip({
  category,
  status,
  value,
  size = 'sm',
}: {
  category: VerificationCategory
  status: VerificationStatus
  value?: string | null
  size?: 'sm' | 'md'
}) {
  const Icon = CATEGORY_ICON[category]
  const s = STATUS_STYLE[status]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border font-medium',
        s.cls,
        size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-2.5 py-1 text-xs'
      )}
      title={`${CATEGORY_LABEL[category]} — ${s.label}${value ? ` · ${value}` : ''}`}
      role="img"
      aria-label={`${CATEGORY_LABEL[category]} verification: ${s.label.toLowerCase()}${value ? `, ${value}` : ''}`}
    >
      <Icon className={size === 'sm' ? 'h-3 w-3' : 'h-3.5 w-3.5'} aria-hidden="true" />
      {CATEGORY_LABEL[category]}
      <span className="sr-only">— {s.label}</span>
    </span>
  )
}

export function VerifiedShield({ count, total = 6 }: { count: number; total?: number }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full bg-gold/15 border border-gold/30 text-gold-foreground dark:text-gold px-2 py-0.5 text-[11px] font-semibold"
      role="img"
      aria-label={`${count} of ${total} verification categories passed`}
    >
      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
      {count}/{total} verified
      <span className="sr-only">categories verified</span>
    </span>
  )
}
