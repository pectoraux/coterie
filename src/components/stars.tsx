'use client'

import { Star } from 'lucide-react'
import { cn } from '@/lib/utils'

export function Stars({ value, size = 14, className }: { value: number; size?: number; className?: string }) {
  return (
    <span
      className={cn('inline-flex items-center gap-0.5', className)}
      role="img"
      aria-label={`Rated ${value.toFixed(1)} out of 5 stars`}
    >
      {[1, 2, 3, 4, 5].map((i) => {
        const fill = Math.max(0, Math.min(1, value - (i - 1)))
        return (
          <span key={i} className="relative" style={{ width: size, height: size }} aria-hidden="true">
            <Star className="absolute inset-0 text-muted-foreground/30" style={{ width: size, height: size }} />
            <span className="absolute inset-0 overflow-hidden" style={{ width: size * fill }}>
              <Star className="text-gold fill-gold" style={{ width: size, height: size }} />
            </span>
          </span>
        )
      })}
    </span>
  )
}
