/**
 * CDN URL helpers.
 *
 * When a CDN sits in front of the storage provider (CloudFront /
 * Cloudflare / Akamai / Azure CDN), set `CDN_BASE_URL` to the CDN's
 * public hostname. `getCdnUrl(key)` then returns
 * `${CDN_BASE_URL}/${key}` instead of the storage URL — so the
 * browser fetches the asset from the edge, not the origin.
 *
 * For responsive images, the media upload route persists size variants
 * with a `.large` / `.medium` / `.small` / `.thumbnail` suffix (see
 * `image-optimization.ts`). `getOptimizedUrl(key, size)` builds the
 * CDN URL for the requested size.
 *
 * If `CDN_BASE_URL` is not set, falls back to the storage provider's
 * own URL (signed for private objects, public for public objects).
 *
 * Server-only (uses `getStorageProvider()`).
 */

import { getStorageProvider } from './registry'
import { sizeSuffix, type ResponsiveSize } from './image-optimization'

const CDN_BASE_URL = process.env.CDN_BASE_URL

/**
 * Return the CDN URL for an object if `CDN_BASE_URL` is set, else the
 * storage URL. For public objects the storage URL is stable; for
 * private objects it's a signed URL (default 15 min TTL).
 */
export async function getCdnUrl(key: string): Promise<string> {
  if (CDN_BASE_URL) {
    return `${CDN_BASE_URL.replace(/\/$/, '')}/${key}`
  }
  // Fall back to the storage provider — assume public object (public
  // objects have a stable URL; private ones require `getSignedUrl`).
  // Callers fetching private objects through a CDN should configure
  // the CDN to sign origin requests instead.
  const storage = getStorageProvider()
  // Try public URL by re-uploading is not an option — use signed URL.
  return storage.getSignedUrl(key)
}

/**
 * Synchronous variant — only returns the CDN URL (no signed-URL
 * fallback). Use this for public objects when you know `CDN_BASE_URL`
 * is set (e.g. rendering `<img src>` in a server component).
 */
export function getCdnUrlSync(key: string): string {
  if (CDN_BASE_URL) {
    return `${CDN_BASE_URL.replace(/\/$/, '')}/${key}`
  }
  // Best-effort: return a relative path so the browser hits the
  // /storage/[...path] route, which serves public objects directly.
  return `/storage/${key.replace(/^\/+/, '')}`
}

/**
 * Build the CDN URL for a specific responsive size variant.
 *
 *   getOptimizedUrl('profiles/u1/avatar.webp', 'large')
 *   → 'https://cdn.coterie.app/profiles/u1/avatar.large.webp'
 *
 * For `size: 'original'` the key is returned unchanged.
 */
export function getOptimizedUrl(key: string, size: ResponsiveSize): string {
  const sizedKey = sizeSuffix(key, size)
  return getCdnUrlSync(sizedKey)
}

/**
 * Build a full `srcset` string for an `<img>` element. Useful for
 * server-rendered components that want to ship a responsive image
 * without client-side JS.
 *
 *   getSrcset('profiles/u1/avatar.webp')
 *   → 'https://cdn.coterie.app/profiles/u1/avatar.thumbnail.webp 200w,
 *       https://cdn.coterie.app/profiles/u1/avatar.small.webp 400w,
 *       https://cdn.coterie.app/profiles/u1/avatar.medium.webp 800w,
 *       https://cdn.coterie.app/profiles/u1/avatar.large.webp 1600w'
 */
export function getSrcset(key: string): string {
  const sizes: Array<{ size: ResponsiveSize; width: number }> = [
    { size: 'thumbnail', width: 200 },
    { size: 'small', width: 400 },
    { size: 'medium', width: 800 },
    { size: 'large', width: 1600 },
  ]
  return sizes
    .map(({ size, width }) => `${getOptimizedUrl(key, size)} ${width}w`)
    .join(', ')
}

/**
 * Return true if a CDN is configured. Useful for conditional logging
 * (e.g. "serving from CDN" vs "serving from origin").
 */
export function isCdnConfigured(): boolean {
  return !!CDN_BASE_URL
}
