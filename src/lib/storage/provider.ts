/**
 * Provider-agnostic media storage abstraction.
 *
 * The Coterie platform never stores user-uploaded images or videos in the
 * local filesystem in production. This interface is the single seam through
 * which the rest of the codebase reads and writes media. Concrete
 * implementations live under `./providers/*` and are selected at boot by
 * `getStorageProvider()` based on the `STORAGE_PROVIDER` env var.
 *
 * Vocabulary:
 *  - `key`  — a path-like identifier (e.g. `profiles/{userId}/avatar-123.webp`)
 *             the caller chooses. It is opaque to the provider — the provider
 *             may use it directly as the object key, but it MUST be returned
 *             verbatim from `upload` / `uploadFromStream` so the caller can
 *             persist the canonical reference.
 *  - `url`  — a stable, world-accessible URL when `public: true`, OR a
 *             pre-signed URL (default 15 min) when `public: false`. For the
 *             local provider, public URLs are served by the
 *             `/storage/[...path]` Next.js route.
 *
 * Server-only. No routes. No tests.
 */

export interface UploadOptions {
  /**
   * If true, the uploaded object should be world-readable via a stable URL
   * returned in `url`. If false/undefined, the object is private and access
   * requires `getSignedUrl()`.
   */
  public?: boolean
  /**
   * Optional content-disposition hint (e.g. `inline` / `attachment`).
   * Providers that don't support this may ignore it.
   */
  disposition?: 'inline' | 'attachment'
  /**
   * Optional filename to attach as the response's `filename` parameter.
   */
  filename?: string
  /**
   * Optional cache-control max-age (seconds) for the served object.
   */
  cacheMaxAgeSec?: number
}

export interface UploadResult {
  /** World-accessible URL (stable for public objects, signed otherwise). */
  url: string
  /** The canonical object key (echoed back from the provider). */
  key: string
  /** Optional entity tag (md5 / sha hash) for cache validation. */
  etag?: string
}

export interface ListOptions {
  /** Maximum number of keys to return (default 1000). */
  limit?: number
  /** Opaque continuation cursor returned by a previous `list()` call. */
  cursor?: string
}

export interface ListResult {
  keys: string[]
  /** Set if there are more keys; pass back into the next `list()` call. */
  nextCursor?: string
}

export interface StorageProvider {
  /** Provider name — `'local' | 's3' | 'gcs' | 'firebase'`. */
  readonly name: string

  /**
   * Upload a Buffer to the given key. Returns the canonical URL + key.
   */
  upload(
    key: string,
    data: Buffer,
    contentType: string,
    opts?: UploadOptions,
  ): Promise<UploadResult>

  /**
   * Upload from a Node ReadableStream. Used for large objects that should
   * not be buffered into memory (e.g. video uploads).
   */
  uploadFromStream(
    key: string,
    stream: NodeJS.ReadableStream,
    contentType: string,
    opts?: UploadOptions,
  ): Promise<UploadResult>

  /**
   * Download the object as a Buffer. Throws if the key does not exist.
   */
  download(key: string): Promise<Buffer>

  /**
   * Generate a short-lived signed URL granting read access to a private
   * object. `expiresInSec` defaults to 900 (15 min).
   */
  getSignedUrl(key: string, expiresInSec?: number): Promise<string>

  /** Delete the object. No-op if the key does not exist. */
  delete(key: string): Promise<void>

  /** Returns true if an object with the given key exists. */
  exists(key: string): Promise<boolean>

  /** List object keys under the given prefix. */
  list(prefix: string, opts?: ListOptions): Promise<ListResult>
}
