/**
 * AWS S3 storage provider.
 *
 * Reads the following env vars:
 *  - S3_BUCKET            (required)
 *  - S3_REGION            (required)
 *  - S3_ACCESS_KEY_ID     (optional — falls back to the SDK's default chain)
 *  - S3_SECRET_ACCESS_KEY (optional)
 *  - S3_ENDPOINT          (optional — for R2 / Minio / etc.)
 *  - S3_PUBLIC_BASE_URL   (optional — override the URL for public objects,
 *                          e.g. a CloudFront distribution)
 *
 * Public objects return a stable URL of the form:
 *   `${publicBaseUrl or https://${bucket}.s3.${region}.amazonaws.com}/${key}`
 *
 * Private objects return a pre-signed GetObject URL (default 15 min).
 *
 * Server-only.
 */

import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
} from '@aws-sdk/client-s3'
import { getSignedUrl as awsGetSignedUrl } from '@aws-sdk/s3-request-presigner'
import { Readable } from 'node:stream'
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
  if (!v) throw new Error(`S3StorageProvider: missing required env var ${name}`)
  return v
}

export class S3StorageProvider implements StorageProvider {
  readonly name = 's3'
  private readonly client: S3Client
  private readonly bucket: string
  private readonly region: string
  private readonly publicBaseUrl: string | undefined

  constructor() {
    this.bucket = requireEnv('S3_BUCKET')
    this.region = requireEnv('S3_REGION')
    const accessKeyId = process.env.S3_ACCESS_KEY_ID
    const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY
    this.client = new S3Client({
      region: this.region,
      endpoint: process.env.S3_ENDPOINT || undefined,
      forcePathStyle: !!process.env.S3_ENDPOINT,
      credentials: accessKeyId && secretAccessKey ? { accessKeyId, secretAccessKey } : undefined,
    })
    this.publicBaseUrl = process.env.S3_PUBLIC_BASE_URL
  }

  private publicUrl(key: string): string {
    if (this.publicBaseUrl) return `${this.publicBaseUrl.replace(/\/$/, '')}/${key}`
    return `https://${this.bucket}.s3.${this.region}.amazonaws.com/${key}`
  }

  async upload(
    key: string,
    data: Buffer,
    contentType: string,
    opts?: UploadOptions,
  ): Promise<UploadResult> {
    const cmd = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: data,
      ContentType: contentType,
      ACL: opts?.public ? 'public-read' : undefined,
      CacheControl: opts?.cacheMaxAgeSec
        ? `max-age=${opts.cacheMaxAgeSec}`
        : undefined,
      ContentDisposition: opts?.filename
        ? `${opts.disposition ?? 'inline'}; filename="${opts.filename}"`
        : opts?.disposition,
    })
    const out = await this.client.send(cmd)
    const etag = out.ETag ? out.ETag.replace(/"/g, '') : undefined
    const url = opts?.public
      ? this.publicUrl(key)
      : await this.getSignedUrl(key, DEFAULT_SIGNED_TTL_SEC)
    return { url, key, etag }
  }

  async uploadFromStream(
    key: string,
    stream: NodeJS.ReadableStream,
    contentType: string,
    opts?: UploadOptions,
  ): Promise<UploadResult> {
    // Buffer the stream — S3 PutObject requires the full content length up
    // front, and we don't want to deal with multipart-upload complexity in
    // the abstraction. For truly large objects, callers should chunk
    // themselves or use a dedicated uploader.
    const chunks: Buffer[] = []
    for await (const chunk of stream as any) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return this.upload(key, Buffer.concat(chunks), contentType, opts)
  }

  async download(key: string): Promise<Buffer> {
    const cmd = new GetObjectCommand({ Bucket: this.bucket, Key: key })
    const out = await this.client.send(cmd)
    if (!out.Body) throw new Error(`S3 object not found: ${key}`)
    const chunks: Buffer[] = []
    // The SDK v3 Body is a Readable stream in Node.
    for await (const chunk of out.Body as Readable) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return Buffer.concat(chunks)
  }

  async getSignedUrl(key: string, expiresInSec: number = DEFAULT_SIGNED_TTL_SEC): Promise<string> {
    const cmd = new GetObjectCommand({ Bucket: this.bucket, Key: key })
    return awsGetSignedUrl(this.client, cmd, { expiresIn: expiresInSec })
  }

  async delete(key: string): Promise<void> {
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    )
  }

  async exists(key: string): Promise<boolean> {
    try {
      await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: key }),
      )
      return true
    } catch (err: any) {
      if (err?.name === 'NotFound' || err?.$metadata?.httpStatusCode === 404) {
        return false
      }
      throw err
    }
  }

  async list(prefix: string, opts: ListOptions = {}): Promise<ListResult> {
    const keys: string[] = []
    let nextCursor: string | undefined = opts.cursor
    const limit = opts.limit ?? 1000
    // Single round-trip per call — for paginating huge prefixes, callers
    // should pass `nextCursor` back. We only fetch up to `limit` keys.
    const out = await this.client.send(
      new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: prefix,
        MaxKeys: limit,
        ContinuationToken: nextCursor,
      }),
    )
    if (out.Contents) {
      for (const o of out.Contents) {
        if (o.Key) keys.push(o.Key)
      }
    }
    nextCursor = out.IsTruncated ? out.NextContinuationToken : undefined
    return { keys, nextCursor }
  }
}
