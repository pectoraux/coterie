/**
 * Media upload / processing / access-control service.
 *
 * Sits one layer above the {@link StorageProvider} abstraction. Knows about
 * Coterie-specific concerns:
 *   - key conventions (profiles/, verification/, chat/)
 *   - public vs private ACL per media kind
 *   - mime-type + size validation
 *   - thumbnail generation for images (via `sharp`)
 *
 * `MediaUploadService` is the write path (called from /api/media/upload).
 * `MediaProcessingService` is the validation + thumbnail pipeline.
 * `MediaAccessPolicy` answers "can user X see media Y?".
 *
 * Server-only.
 */

import { randomBytes } from 'node:crypto'
import { getStorageProvider } from './registry'
import type { UploadResult } from './provider'

// ─────────────────────────────────────────────────────────────────────────────
// Types
// ─────────────────────────────────────────────────────────────────────────────

export type MediaKind = 'avatar' | 'cover' | 'evidence' | 'chat_attachment'

export interface IncomingFile {
  buffer: Buffer
  mimetype: string
  originalName: string
}

export interface MediaUploadResult {
  url: string
  key: string
  thumbnailUrl?: string
  thumbnailKey?: string
}

export interface ProcessedImageResult {
  buffer: Buffer
  width: number
  height: number
  format: string
}

// ─────────────────────────────────────────────────────────────────────────────
// Helpers
// ─────────────────────────────────────────────────────────────────────────────

const IMAGE_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp'])
const ALLOWED_MIMES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'video/mp4',
  'application/pdf',
])

const MAX_IMAGE_BYTES = 10 * 1024 * 1024 // 10 MB
const MAX_VIDEO_BYTES = 100 * 1024 * 1024 // 100 MB
const MAX_PDF_BYTES = 25 * 1024 * 1024 // 25 MB

function extensionForMime(mime: string): string {
  switch (mime) {
    case 'image/jpeg':
      return 'jpg'
    case 'image/png':
      return 'png'
    case 'image/webp':
      return 'webp'
    case 'video/mp4':
      return 'mp4'
    case 'application/pdf':
      return 'pdf'
    default:
      return 'bin'
  }
}

function randomId(len: number = 8): string {
  return randomBytes(len).toString('hex')
}

// ─────────────────────────────────────────────────────────────────────────────
// MediaProcessingService — validation + thumbnail pipeline
// ─────────────────────────────────────────────────────────────────────────────

export class MediaProcessingService {
  /**
   * Validate that an incoming file is one of the allowed mimetypes and
   * within the size limit for its kind. Throws on violation.
   */
  validate(file: IncomingFile): void {
    if (!ALLOWED_MIMES.has(file.mimetype)) {
      throw new Error(
        `Unsupported media type: ${file.mimetype}. Allowed: ${[...ALLOWED_MIMES].join(', ')}.`,
      )
    }
    const isImage = IMAGE_MIMES.has(file.mimetype)
    const isVideo = file.mimetype === 'video/mp4'
    const isPdf = file.mimetype === 'application/pdf'
    const max = isImage ? MAX_IMAGE_BYTES : isVideo ? MAX_VIDEO_BYTES : isPdf ? MAX_PDF_BYTES : MAX_IMAGE_BYTES
    if (file.buffer.byteLength > max) {
      throw new Error(
        `File too large: ${(file.buffer.byteLength / 1024 / 1024).toFixed(2)} MB exceeds ${(max / 1024 / 1024).toFixed(0)} MB limit for ${file.mimetype}.`,
      )
    }
  }

  /**
   * Convert an image Buffer to a normalized format. `opts.format` defaults
   * to `webp`; `opts.quality` defaults to 82. `opts.maxWidth`/`maxHeight`
   * preserve aspect ratio.
   *
   * Uses `sharp` (already installed). Lazy-imported so routes that don't
   * process images don't pay the cost.
   */
  async processImage(
    buffer: Buffer,
    opts: {
      format?: 'webp' | 'jpeg' | 'png'
      quality?: number
      maxWidth?: number
      maxHeight?: number
    } = {},
  ): Promise<ProcessedImageResult> {
    const sharp = (await import('sharp')).default
    const format = opts.format ?? 'webp'
    let pipeline = sharp(buffer, { failOn: 'truncated' })
    if (opts.maxWidth || opts.maxHeight) {
      pipeline = pipeline.resize({
        width: opts.maxWidth,
        height: opts.maxHeight,
        fit: 'inside',
        withoutEnlargement: true,
      })
    }
    if (format === 'jpeg') {
      pipeline = pipeline.jpeg({ quality: opts.quality ?? 82, mozjpeg: true })
    } else if (format === 'png') {
      pipeline = pipeline.png({ compressionLevel: 9 })
    } else {
      pipeline = pipeline.webp({ quality: opts.quality ?? 82 })
    }
    const out = await pipeline.toBuffer({ resolveWithObject: true })
    return {
      buffer: out.data,
      width: out.info.width,
      height: out.info.height,
      format: out.info.format,
    }
  }

  /**
   * Generate a 200x200 cover-fit webp thumbnail for an image. Returns null
   * if `sharp` cannot decode the input (caller should treat as "no
   * thumbnail available").
   */
  async generateThumbnail(
    buffer: Buffer,
    size: number = 200,
  ): Promise<Buffer | null> {
    try {
      const sharp = (await import('sharp')).default
      const out = await sharp(buffer, { failOn: 'truncated' })
        .resize(size, size, { fit: 'cover', position: 'center' })
        .webp({ quality: 75 })
        .toBuffer()
      return out
    } catch {
      return null
    }
  }
}

export const mediaProcessingService = new MediaProcessingService()

// ─────────────────────────────────────────────────────────────────────────────
// MediaUploadService — write path
// ─────────────────────────────────────────────────────────────────────────────

export class MediaUploadService {
  private readonly processing: MediaProcessingService

  constructor(processing: MediaProcessingService = mediaProcessingService) {
    this.processing = processing
  }

  /**
   * Upload an avatar. Key: `profiles/{userId}/avatar-{ts}-{rand}.ext`.
   * Public. A 200x200 webp thumbnail is generated alongside.
   */
  async uploadProfileImage(
    userId: string,
    file: IncomingFile,
    kind: 'avatar' | 'cover' = 'avatar',
  ): Promise<MediaUploadResult> {
    this.processing.validate(file)
    const ext = extensionForMime(file.mimetype)
    const ts = Date.now()
    const rand = randomId(6)
    const key = `profiles/${userId}/${kind}-${ts}-${rand}.${ext}`

    // Re-encode images to webp for smaller payloads + uniform serving.
    let buffer = file.buffer
    let contentType = file.mimetype
    if (IMAGE_MIMES.has(file.mimetype)) {
      try {
        const processed = await this.processing.processImage(file.buffer, {
          format: 'webp',
          quality: 82,
          maxWidth: kind === 'cover' ? 1600 : 1024,
          maxHeight: kind === 'cover' ? 600 : 1024,
        })
        buffer = processed.buffer
        contentType = 'image/webp'
      } catch {
        // Use original buffer if sharp can't decode.
      }
    }

    const storage = getStorageProvider()
    const result: UploadResult = await storage.upload(key, buffer, contentType, {
      public: true,
      cacheMaxAgeSec: 60 * 60 * 24 * 30,
    })

    // Thumbnail only for avatars.
    if (kind === 'avatar' && IMAGE_MIMES.has(contentType)) {
      const thumb = await this.processing.generateThumbnail(buffer)
      if (thumb) {
        const thumbKey = key.replace(/\.[^.]+$/, '.thumb.webp')
        const thumbResult = await storage.upload(thumbKey, thumb, 'image/webp', {
          public: true,
          cacheMaxAgeSec: 60 * 60 * 24 * 30,
        })
        return {
          url: result.url,
          key: result.key,
          thumbnailUrl: thumbResult.url,
          thumbnailKey: thumbResult.key,
        }
      }
    }
    return { url: result.url, key: result.key }
  }

  async uploadCoverImage(userId: string, file: IncomingFile): Promise<MediaUploadResult> {
    return this.uploadProfileImage(userId, file, 'cover')
  }

  /**
   * Upload verification evidence. PRIVATE — only the requesting user +
   * verification agents + admins may access. Returns a signed URL valid
   * for the default window (15 min). Callers should persist `key` and
   * re-issue signed URLs on demand.
   */
  async uploadVerificationEvidence(
    userId: string,
    requestId: string,
    file: IncomingFile,
  ): Promise<MediaUploadResult> {
    this.processing.validate(file)
    const ext = extensionForMime(file.mimetype)
    const ts = Date.now()
    const rand = randomId(6)
    const key = `verification/${userId}/${requestId}/${ts}-${rand}.${ext}`

    const storage = getStorageProvider()
    const result = await storage.upload(key, file.buffer, file.mimetype, {
      public: false,
    })

    // Generate a thumbnail for image evidence to display in admin review.
    let thumbnailUrl: string | undefined
    let thumbnailKey: string | undefined
    if (IMAGE_MIMES.has(file.mimetype)) {
      const thumb = await this.processing.generateThumbnail(file.buffer)
      if (thumb) {
        thumbnailKey = key.replace(/\.[^.]+$/, '.thumb.webp')
        const thumbResult = await storage.upload(thumbnailKey, thumb, 'image/webp', {
          public: false,
        })
        thumbnailUrl = thumbResult.url
      }
    }
    return { url: result.url, key: result.key, thumbnailUrl, thumbnailKey }
  }

  /**
   * Upload a chat attachment. PRIVATE — only conversation participants.
   * Generates an image thumbnail for inline preview.
   */
  async uploadChatAttachment(
    conversationId: string,
    file: IncomingFile,
  ): Promise<MediaUploadResult> {
    this.processing.validate(file)
    const ext = extensionForMime(file.mimetype)
    const ts = Date.now()
    const rand = randomId(6)
    const key = `chat/${conversationId}/${ts}-${rand}.${ext}`

    const storage = getStorageProvider()
    const result = await storage.upload(key, file.buffer, file.mimetype, {
      public: false,
    })

    let thumbnailUrl: string | undefined
    let thumbnailKey: string | undefined
    if (IMAGE_MIMES.has(file.mimetype)) {
      const thumb = await this.processing.generateThumbnail(file.buffer)
      if (thumb) {
        thumbnailKey = key.replace(/\.[^.]+$/, '.thumb.webp')
        const thumbResult = await storage.upload(thumbnailKey, thumb, 'image/webp', {
          public: false,
        })
        thumbnailUrl = thumbResult.url
      }
    }
    return { url: result.url, key: result.key, thumbnailUrl, thumbnailKey }
  }
}

export const mediaUploadService = new MediaUploadService()

// ─────────────────────────────────────────────────────────────────────────────
// MediaAccessPolicy — authorization for reading media
// ─────────────────────────────────────────────────────────────────────────────

export interface AccessContext {
  /** The user requesting access. */
  userId: string
  /** Their role. */
  role: string
  /** Optional DB handle (lazy import keeps this server-only). */
  db?: typeof import('@/lib/db')['db']
}

export class MediaAccessPolicy {
  /**
   * Decide whether `userId` can access the object at `mediaKey`.
   *
   * Returns:
   *   - `true` if the object is public OR the user is authorized.
   *   - `false` if denied.
   *   - a `string` (signed URL) if authorized AND the object is private.
   */
  async canAccess(
    userId: string,
    mediaKey: string,
    context: AccessContext,
  ): Promise<boolean | string> {
    // Public objects — anything under `profiles/`.
    if (mediaKey.startsWith('profiles/')) {
      return true
    }

    // Admin / super-admin / verification-agent / moderator can see all
    // private media (verification evidence + chat for moderation).
    const elevatedRoles = new Set([
      'SUPER_ADMIN',
      'ADMIN',
      'VERIFICATION_AGENT',
      'MODERATOR',
      'FINANCE',
    ])
    const isElevated = elevatedRoles.has(context.role)

    // Verification evidence — owner + elevated.
    if (mediaKey.startsWith('verification/')) {
      // key shape: verification/{userId}/{requestId}/...
      const parts = mediaKey.split('/')
      const ownerUserId = parts[1]
      if (ownerUserId === userId || isElevated) {
        const storage = getStorageProvider()
        return storage.getSignedUrl(mediaKey)
      }
      return false
    }

    // Chat attachments — only conversation participants + moderators.
    if (mediaKey.startsWith('chat/')) {
      // key shape: chat/{conversationId}/...
      const parts = mediaKey.split('/')
      const conversationId = parts[1]
      if (!conversationId) return false
      if (isElevated && context.role !== 'FINANCE') {
        const storage = getStorageProvider()
        return storage.getSignedUrl(mediaKey)
      }
      const { db } = await import('@/lib/db')
      const conv = await db.conversation.findUnique({
        where: { id: conversationId },
        select: { userAId: true, userBId: true },
      })
      if (!conv) return false
      if (conv.userAId === userId || conv.userBId === userId) {
        const storage = getStorageProvider()
        return storage.getSignedUrl(mediaKey)
      }
      return false
    }

    // Unknown prefix — deny by default.
    return false
  }
}

export const mediaAccessPolicy = new MediaAccessPolicy()
