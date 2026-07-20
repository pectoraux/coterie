/**
 * Image optimization pipeline.
 *
 * Uses `sharp` (already a dependency) to:
 *  - resize / re-encode to a target format + quality
 *  - generate a full set of responsive sizes (1600 / 800 / 400 / 200 / 100)
 *  - convert to WebP (≈30% smaller than JPEG at equivalent quality)
 *  - convert to AVIF (≈50% smaller than JPEG at equivalent quality —
 *    supported by all modern browsers since 2022)
 *
 * The media upload route calls `generateResponsiveSizes()` for every
 * image so the frontend can pick the best size via `srcset` (see
 * `cdn.ts` for the URL helper).
 *
 * All functions are pure (no I/O, no storage) — they take a Buffer
 * and return a Buffer. The caller decides where to persist the result.
 *
 * Server-only.
 */

import type { FormatEnum } from 'sharp'

export type ImageFormat = 'jpeg' | 'png' | 'webp' | 'avif'

export interface OptimizeOptions {
  /** Target width in px. Aspect ratio preserved unless `height` is also set. */
  width?: number
  /** Target height in px. */
  height?: number
  /** Output quality (1-100). Default 82 (visually lossless for most photos). */
  quality?: number
  /** Output format. Default `webp`. */
  format?: ImageFormat
  /** Resize fit — `cover` (crop), `inside` (letterbox), `outside` (fill). */
  fit?: 'cover' | 'contain' | 'inside' | 'outside'
}

export interface OptimizedImage {
  buffer: Buffer
  width: number
  height: number
  format: string
  size: number
}

export interface ResponsiveSizes {
  original: OptimizedImage
  large: OptimizedImage      // 1600px
  medium: OptimizedImage     // 800px
  small: OptimizedImage      // 400px
  thumbnail: OptimizedImage  // 200px
  // WebP + AVIF variants of the original — for clients that support them.
  webp?: OptimizedImage
  avif?: OptimizedImage
}

const RESPONSIVE_WIDTHS = {
  thumbnail: 200,
  small: 400,
  medium: 800,
  large: 1600,
} as const

/**
 * Optimize an image buffer. `sharp` is lazy-imported so routes that
 * don't process images don't pay the cost.
 *
 * Throws on truncated / corrupt input. Callers should catch + fall
 * back to the original buffer (see `MediaProcessingService.processImage`
 * for the existing pattern).
 */
export async function optimizeImage(
  buffer: Buffer,
  opts: OptimizeOptions = {},
): Promise<OptimizedImage> {
  const sharp = (await import('sharp')).default
  const format = opts.format ?? 'webp'
  const quality = Math.min(100, Math.max(1, opts.quality ?? 82))
  const fit = opts.fit ?? 'inside'

  let pipeline = sharp(buffer, { failOn: 'truncated' })
  if (opts.width || opts.height) {
    pipeline = pipeline.resize({
      width: opts.width,
      height: opts.height,
      fit,
      withoutEnlargement: true,
    })
  }
  switch (format) {
    case 'jpeg':
      pipeline = pipeline.jpeg({ quality, mozjpeg: true })
      break
    case 'png':
      pipeline = pipeline.png({ compressionLevel: 9 })
      break
    case 'avif':
      pipeline = pipeline.avif({ quality, effort: 4 })
      break
    case 'webp':
    default:
      pipeline = pipeline.webp({ quality })
      break
  }
  const out = await pipeline.toBuffer({ resolveWithObject: true })
  return {
    buffer: out.data,
    width: out.info.width,
    height: out.info.height,
    format: out.info.format,
    size: out.info.size,
  }
}

/**
 * Generate the full responsive-size set + WebP + AVIF variants for an
 * image. Used by the media upload route — each variant is persisted
 * to storage under a key suffixed with the size (e.g.
 * `profiles/{userId}/avatar-123.large.webp`).
 *
 * The `original` is re-encoded to WebP at the source resolution (we
 * don't preserve the original format — every public image is served
 * as WebP by default). If you need to preserve the source bytes, call
 * `optimizeImage()` directly.
 */
export async function generateResponsiveSizes(
  buffer: Buffer,
  opts: { quality?: number; withAvif?: boolean } = {},
): Promise<ResponsiveSizes> {
  const quality = opts.quality ?? 82
  const sharp = (await import('sharp')).default
  // Read the source metadata first so we know the natural dimensions
  // — `sharp.resize` with `withoutEnlargement: true` skips upsizing.
  const meta = await sharp(buffer, { failOn: 'truncated' }).metadata()

  const [original, large, medium, small, thumbnail] = await Promise.all([
    optimizeImage(buffer, { format: 'webp', quality }),
    optimizeImage(buffer, { format: 'webp', quality, width: RESPONSIVE_WIDTHS.large }),
    optimizeImage(buffer, { format: 'webp', quality, width: RESPONSIVE_WIDTHS.medium }),
    optimizeImage(buffer, { format: 'webp', quality, width: RESPONSIVE_WIDTHS.small }),
    optimizeImage(buffer, { format: 'webp', quality: 70, width: RESPONSIVE_WIDTHS.thumbnail }),
  ])

  const webp = original // already webp

  let avif: OptimizedImage | undefined
  if (opts.withAvif !== false && meta.width && meta.width >= 200) {
    try {
      avif = await optimizeImage(buffer, {
        format: 'avif',
        quality: Math.min(60, quality - 10),
      })
    } catch {
      // AVIF encoding can OOM on very large images — skip silently.
    }
  }

  return { original, large, medium, small, thumbnail, webp, avif }
}

/**
 * Convert an image buffer to WebP. Convenience wrapper around
 * `optimizeImage({ format: 'webp' })`.
 */
export async function generateWebp(
  buffer: Buffer,
  quality: number = 82,
): Promise<Buffer> {
  const out = await optimizeImage(buffer, { format: 'webp', quality })
  return out.buffer
}

/**
 * Convert an image buffer to AVIF. AVIF achieves ~50% smaller payloads
 * than JPEG at equivalent visual quality, but encoding is ~5x slower
 * than WebP — use it for assets served many times (avatars, covers),
 * not for ephemeral uploads (chat attachments).
 */
export async function generateAvif(
  buffer: Buffer,
  quality: number = 50,
): Promise<Buffer> {
  const out = await optimizeImage(buffer, { format: 'avif', quality })
  return out.buffer
}

/**
 * Suffix a storage key with the responsive size label.
 *
 *   `profiles/u1/avatar-123.webp` + `large` →
 *   `profiles/u1/avatar-123.large.webp`
 */
export function sizeSuffix(key: string, size: keyof typeof RESPONSIVE_WIDTHS | 'original'): string {
  if (size === 'original') return key
  return key.replace(/(\.[^.]+)$/, `.${size}$1`)
}

export type ResponsiveSize = 'original' | 'large' | 'medium' | 'small' | 'thumbnail'

export const RESPONSIVE_SIZE_WIDTHS: Record<ResponsiveSize, number | null> = {
  original: null,
  large: RESPONSIVE_WIDTHS.large,
  medium: RESPONSIVE_WIDTHS.medium,
  small: RESPONSIVE_WIDTHS.small,
  thumbnail: RESPONSIVE_WIDTHS.thumbnail,
}

// Re-export for callers that need to detect format support.
export type { FormatEnum }
