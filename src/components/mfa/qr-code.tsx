'use client'

import { useEffect, useState } from 'react'
import QRCode from 'qrcode'

interface Props {
  value: string
  /** Pixel size of the rendered QR code (square). */
  size?: number
  className?: string
}

/**
 * Lightweight QR code renderer — uses the `qrcode` package to render a
 * data URL on the client. Falls back to a "QR code unavailable" placeholder
 * if the value can't be encoded.
 */
export function QrCode({ value, size = 200, className }: Props) {
  const [dataUrl, setDataUrl] = useState<string | null>(null)
  const [error, setError] = useState(false)

  useEffect(() => {
    let cancelled = false
    QRCode.toDataURL(value, {
      width: size,
      margin: 2,
      errorCorrectionLevel: 'M',
      color: {
        dark: '#022c22', // emerald-950
        light: '#ffffff',
      },
    })
      .then((url) => {
        if (!cancelled) {
          setDataUrl(url)
          setError(false)
        }
      })
      .catch(() => {
        if (!cancelled) setError(true)
      })
    return () => {
      cancelled = true
    }
  }, [value, size])

  if (error) {
    return (
      <div
        className={className}
        style={{ width: size, height: size }}
        aria-label="QR code could not be generated"
        role="img"
      >
        <div className="w-full h-full flex items-center justify-center bg-muted rounded-md text-xs text-muted-foreground">
          QR unavailable
        </div>
      </div>
    )
  }

  if (!dataUrl) {
    return (
      <div
        className={className}
        style={{ width: size, height: size }}
        aria-busy="true"
        aria-label="Generating QR code"
        role="img"
      >
        <div className="w-full h-full bg-muted animate-pulse rounded-md" />
      </div>
    )
  }

  return (
    <img
      src={dataUrl}
      width={size}
      height={size}
      alt="Scan with your authenticator app"
      className={className}
    />
  )
}
