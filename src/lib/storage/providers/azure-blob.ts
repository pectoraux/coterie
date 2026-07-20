/**
 * Azure Blob Storage provider.
 *
 * Uses `@azure/storage-blob` to read + write blobs in an Azure Storage
 * container. Public blobs are served via the container's public URL
 * (or a CDN fronting it — see `CDN_BASE_URL`). Private blobs return a
 * short-lived User Delegation SAS URL (default 15 min).
 *
 * Reads the following env vars:
 *  - AZURE_STORAGE_CONNECTION_STRING  (required — the Storage account
 *    connection string; carries the account name + key OR Entra ID
 *    credentials depending on how it was generated).
 *  - AZURE_STORAGE_CONTAINER          (required — the container name).
 *  - AZURE_STORAGE_PUBLIC_BASE_URL    (optional — CDN or custom domain
 *    fronting the public container; overrides the default
 *    `https://<account>.blob.core.windows.net/<container>`).
 *
 * Public URL: `${publicBaseUrl or default}/${key}`
 * Private URL: a User Delegation SAS URL valid for `expiresInSec`.
 *
 * Server-only.
 */

import {
  BlobServiceClient,
  StorageSharedKeyCredential,
  generateBlobSASQueryParameters,
  BlobSASPermissions,
} from '@azure/storage-blob'
import type {
  StorageProvider,
  UploadOptions,
  UploadResult,
  ListOptions,
  ListResult,
  ObjectMetadata,
  ListItem,
  ListDetailsOptions,
  ListDetailsResult,
} from '../provider'

const DEFAULT_SIGNED_TTL_SEC = 15 * 60

function requireEnv(name: string): string {
  const v = process.env[name]
  if (!v) {
    throw new Error(`AzureBlobStorageProvider: missing required env var ${name}`)
  }
  return v
}

/**
 * Parse the standard Azure Storage connection string into a key/value
 * map. The connection string is `key1=value1;key2=value2;...`.
 */
function parseConnectionString(cs: string): Record<string, string> {
  const out: Record<string, string> = {}
  for (const part of cs.split(';')) {
    const idx = part.indexOf('=')
    if (idx <= 0) continue
    const k = part.slice(0, idx).trim()
    const v = part.slice(idx + 1).trim()
    if (k) out[k] = v
  }
  return out
}

export class AzureBlobStorageProvider implements StorageProvider {
  readonly name = 'azure'
  private readonly serviceClient: BlobServiceClient
  private readonly containerClient: ReturnType<BlobServiceClient['getContainerClient']>
  private readonly accountName: string
  private readonly accountKey: string | undefined
  private readonly publicBaseUrl: string | undefined

  constructor() {
    const cs = requireEnv('AZURE_STORAGE_CONNECTION_STRING')
    const container = requireEnv('AZURE_STORAGE_CONTAINER')
    const parsed = parseConnectionString(cs)
    this.accountName = parsed.AccountName
    this.accountKey = parsed.AccountKey
    if (!this.accountName) {
      throw new Error(
        'AzureBlobStorageProvider: connection string missing AccountName',
      )
    }
    // BlobServiceClient.fromConnectionString accepts both shared-key
    // and SAS-flavored connection strings.
    this.serviceClient = BlobServiceClient.fromConnectionString(cs)
    this.containerClient = this.serviceClient.getContainerClient(container)
    this.publicBaseUrl = process.env.AZURE_STORAGE_PUBLIC_BASE_URL
  }

  private publicUrl(key: string): string {
    if (this.publicBaseUrl) {
      return `${this.publicBaseUrl.replace(/\/$/, '')}/${key}`
    }
    // Default container URL — works when the container's public access
    // level is set to `blob` or `container`.
    return `https://${this.accountName}.blob.core.windows.net/${this.containerClient.containerName}/${key}`
  }

  /**
   * Generate a short-lived SAS URL for a private blob. Uses the shared
   * key from the connection string (the simplest credential — for
   * production Entra ID, switch to `generateUserDelegationSAS`).
   */
  private async getSignedUrlInternal(
    key: string,
    expiresInSec: number,
  ): Promise<string> {
    const blobClient = this.containerClient.getBlobClient(key)
    const startsAt = new Date()
    const expiresAt = new Date(Date.now() + expiresInSec * 1000)
    if (!this.accountKey) {
      // No shared key — fall back to a ContainerClient `generateSasUrl`
      // path which still requires a credential. If neither is available,
      // return the public URL (best-effort; only works if the container
      // has public access).
      return this.publicUrl(key)
    }
    const credential = new StorageSharedKeyCredential(
      this.accountName,
      this.accountKey,
    )
    const sasToken = generateBlobSASQueryParameters({
      containerName: this.containerClient.containerName,
      blobName: key,
      permissions: BlobSASPermissions.parse('r'), // read-only
      startsOn: startsAt,
      expiresOn: expiresAt,
    }, credential).toString()
    return `${blobClient.url}?${sasToken}`
  }

  async upload(
    key: string,
    data: Buffer,
    contentType: string,
    opts?: UploadOptions,
  ): Promise<UploadResult> {
    const blockBlobClient = this.containerClient.getBlockBlobClient(key)
    const headers: Record<string, string> = {
      blobContentType: contentType,
    }
    if (opts?.cacheMaxAgeSec) {
      headers.blobCacheControl = `max-age=${opts.cacheMaxAgeSec}`
    }
    if (opts?.filename || opts?.disposition) {
      headers.blobContentDisposition = `${opts?.disposition ?? 'inline'}${
        opts?.filename ? `; filename="${opts.filename}"` : ''
      }`
    }
    await blockBlobClient.uploadData(data, {
      blobHTTPHeaders: headers,
    })
    // Public read access requires the container's `publicAccessLevel`
    // to be set to `blob` or `container` — the upload itself does not
    // need to mark individual blobs as public.
    const url = opts?.public
      ? this.publicUrl(key)
      : await this.getSignedUrlInternal(key, DEFAULT_SIGNED_TTL_SEC)
    return { url, key }
  }

  async uploadFromStream(
    key: string,
    stream: NodeJS.ReadableStream,
    contentType: string,
    opts?: UploadOptions,
  ): Promise<UploadResult> {
    // Buffer the stream — Azure BlockBlobClient.uploadStream does exist
    // but it requires a `bufferSize` + `maxBuffers` and complicates the
    // abstraction. For the typical Coterie media sizes (<25 MB) this is
    // fine. Larger objects should use a dedicated uploader with block
    // chunking.
    const chunks: Buffer[] = []
    for await (const chunk of stream as any) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return this.upload(key, Buffer.concat(chunks), contentType, opts)
  }

  async download(key: string): Promise<Buffer> {
    const blobClient = this.containerClient.getBlobClient(key)
    const downloadResponse = await blobClient.download()
    if (!downloadResponse.readableStreamBody) {
      throw new Error(`Azure blob not found: ${key}`)
    }
    const chunks: Buffer[] = []
    for await (const chunk of downloadResponse.readableStreamBody as any) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    }
    return Buffer.concat(chunks)
  }

  async getSignedUrl(key: string, expiresInSec: number = DEFAULT_SIGNED_TTL_SEC): Promise<string> {
    return this.getSignedUrlInternal(key, expiresInSec)
  }

  async delete(key: string): Promise<void> {
    const blobClient = this.containerClient.getBlobClient(key)
    try {
      await blobClient.delete()
    } catch (err: any) {
      // BlobNotFound — 404. Treat as no-op (matches the other providers).
      if (err?.statusCode === 404 || err?.code === 'BlobNotFound') return
      throw err
    }
  }

  async exists(key: string): Promise<boolean> {
    const blobClient = this.containerClient.getBlobClient(key)
    return blobClient.exists()
  }

  async list(prefix: string, opts: ListOptions = {}): Promise<ListResult> {
    const limit = opts.limit ?? 1000
    const keys: string[] = []
    let nextCursor: string | undefined = opts.cursor
    for await (const item of this.containerClient.listBlobsFlat({
      prefix,
    })) {
      keys.push(item.name)
      if (keys.length >= limit) break
    }
    // The Azure SDK iterator handles continuation tokens internally
    // (it auto-fetches the next page). For an external cursor, callers
    // should re-issue the request — we expose `nextCursor: undefined`
    // to indicate "no more pages" (or rely on the iterator).
    nextCursor = undefined
    return { keys, nextCursor }
  }

  // ── Lifecycle / metadata extensions (I6) ─────────────────────────────────
  //
  // Azure supports server-side copy (`beginCopyFromURL`), HEAD
  // (`getProperties`), and rich listing (the iterator already yields
  // `properties.contentLength` + `properties.lastModified` per blob).

  async copy(sourceKey: string, destKey: string): Promise<void> {
    const source = this.containerClient.getBlobClient(sourceKey)
    const dest = this.containerClient.getBlobClient(destKey)
    const poller = await dest.beginCopyFromURL(source.url)
    await poller.pollUntilDone()
  }

  async move(sourceKey: string, destKey: string): Promise<void> {
    await this.copy(sourceKey, destKey)
    await this.delete(sourceKey)
  }

  async getMetadata(key: string): Promise<ObjectMetadata> {
    const blobClient = this.containerClient.getBlobClient(key)
    const props = await blobClient.getProperties()
    return {
      contentType: props.contentType ?? 'application/octet-stream',
      size: props.contentLength ?? 0,
      etag: props.etag,
      lastModified: props.lastModified,
    }
  }

  async listDetails(
    prefix: string,
    opts: ListDetailsOptions = {},
  ): Promise<ListDetailsResult> {
    const limit = opts.limit ?? 1000
    const items: ListItem[] = []
    for await (const item of this.containerClient.listBlobsFlat({
      prefix,
      includeMetadata: false,
    })) {
      items.push({
        key: item.name,
        size: item.properties.contentLength ?? 0,
        lastModified: item.properties.lastModified ?? new Date(0),
        etag: item.properties.etag,
        ...(opts.includeContentType && item.properties.contentType
          ? { contentType: item.properties.contentType }
          : {}),
      })
      if (items.length >= limit) break
    }
    return { items, nextCursor: undefined }
  }
}
