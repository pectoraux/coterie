/**
 * Google Cloud Storage provider.
 *
 * Reads the following env vars:
 *  - GCS_BUCKET      (required)
 *  - GCS_PROJECT_ID  (required)
 *  - GOOGLE_APPLICATION_CREDENTIALS — JSON file path (standard Google SDK
 *    convention; if set, the SDK auto-loads it).
 *  - GCS_CREDENTIALS_JSON — inline JSON credentials (useful for 12-factor
 *    deployments where writing a file is awkward). Mutually exclusive with
 *    GOOGLE_APPLICATION_CREDENTIALS.
 *
 * Public objects return a stable URL of the form:
 *   `https://storage.googleapis.com/${bucket}/${key}`
 *
 * Private objects return a signed GetObject URL (default 15 min).
 *
 * Server-only.
 */

import { Storage } from '@google-cloud/storage'
import type {
  StorageProvider,
  UploadOptions,
  UploadResult,
  ListOptions,
  ListResult,
} from '../provider'

const DEFAULT_SIGNED_TTL_SEC = 15 * 60

function requireEnv(name: string): string {
  const v = process.env[name]
  if (!v) throw new Error(`GCSStorageProvider: missing required env var ${name}`)
  return v
}

export class GCSStorageProvider implements StorageProvider {
  readonly name: string = 'gcs'
  protected readonly storage: Storage
  protected readonly bucket: string

  constructor() {
    this.bucket = requireEnv('GCS_BUCKET')
    const projectId = requireEnv('GCS_PROJECT_ID')
    const inlineCreds = process.env.GCS_CREDENTIALS_JSON
    this.storage = new Storage(
      inlineCreds
        ? { projectId, credentials: JSON.parse(inlineCreds) }
        : { projectId },
    )
  }

  private publicUrl(key: string): string {
    return `https://storage.googleapis.com/${this.bucket}/${key}`
  }

  async upload(
    key: string,
    data: Buffer,
    contentType: string,
    opts?: UploadOptions,
  ): Promise<UploadResult> {
    const file = this.storage.bucket(this.bucket).file(key)
    const metadata: Record<string, unknown> = { contentType }
    if (opts?.cacheMaxAgeSec) {
      metadata.cacheControl = `public, max-age=${opts.cacheMaxAgeSec}`
    }
    if (opts?.filename || opts?.disposition) {
      metadata.contentDisposition = `${opts?.disposition ?? 'inline'}${opts?.filename ? `; filename="${opts.filename}"` : ''}`
    }
    if (opts?.public) {
      metadata.metadata = { ...((metadata.metadata as object) ?? {}), public: 'true' }
    }
    await file.save(data, { metadata, resumable: false })
    if (opts?.public) {
      try {
        await file.makePublic()
      } catch {
        // Best-effort — the bucket may already allow public reads.
      }
    }
    const url = opts?.public
      ? this.publicUrl(key)
      : await this.getSignedUrl(key, DEFAULT_SIGNED_TTL_SEC)
    return { url, key, etag: undefined }
  }

  async uploadFromStream(
    key: string,
    stream: NodeJS.ReadableStream,
    contentType: string,
    opts?: UploadOptions,
  ): Promise<UploadResult> {
    const file = this.storage.bucket(this.bucket).file(key)
    const metadata: Record<string, unknown> = { contentType }
    if (opts?.public) metadata.metadata = { public: 'true' }
    await new Promise<void>((resolve, reject) => {
      const ws = file.createWriteStream({ metadata, resumable: false })
      ;(stream as any).pipe(ws)
      ws.on('finish', resolve)
      ws.on('error', reject)
    })
    if (opts?.public) {
      try {
        await file.makePublic()
      } catch {
        // best-effort
      }
    }
    const url = opts?.public
      ? this.publicUrl(key)
      : await this.getSignedUrl(key, DEFAULT_SIGNED_TTL_SEC)
    return { url, key, etag: undefined }
  }

  async download(key: string): Promise<Buffer> {
    const file = this.storage.bucket(this.bucket).file(key)
    const [exists] = await file.exists()
    if (!exists) throw new Error(`GCS object not found: ${key}`)
    const [buf] = await file.download()
    return buf
  }

  async getSignedUrl(key: string, expiresInSec: number = DEFAULT_SIGNED_TTL_SEC): Promise<string> {
    const file = this.storage.bucket(this.bucket).file(key)
    const [url] = await file.getSignedUrl({
      version: 'v4',
      action: 'read',
      expires: Date.now() + expiresInSec * 1000,
    })
    return url
  }

  async delete(key: string): Promise<void> {
    await this.storage.bucket(this.bucket).file(key).delete({ ignoreNotFound: true })
  }

  async exists(key: string): Promise<boolean> {
    const [exists] = await this.storage.bucket(this.bucket).file(key).exists()
    return exists
  }

  async list(prefix: string, opts: ListOptions = {}): Promise<ListResult> {
    const limit = opts.limit ?? 1000
    const [files, , apiResponse] = await this.storage
      .bucket(this.bucket)
      .getFiles({ prefix, maxResults: limit, pageToken: opts.cursor, autoPaginate: false })
    const keys = files.map((f) => f.name)
    const nextCursor = (apiResponse as any)?.nextPageToken || undefined
    return { keys, nextCursor }
  }
}
