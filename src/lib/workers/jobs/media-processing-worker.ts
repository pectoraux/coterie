/**
 * media-processing-worker
 *
 * Processes uploaded media — primarily for asynchronous thumbnail
 * generation + (in future) video transcoding. Most image uploads are
 * processed synchronously by `MediaUploadService`, but very large
 * images + all video uploads should be enqueued for background
 * processing to keep the request hot-path fast.
 *
 * Job type: `media.process`.
 *
 * Server-only.
 */

import { getStorageProvider } from '@/lib/storage/registry'
import { mediaProcessingService } from '@/lib/storage/media-service'
import { auditLog } from '@/lib/audit'
import { registerWorker } from '../registry'

interface MediaProcessPayload {
  key: string
  /** Optional explicit thumbnail key — defaults to replacing the ext. */
  thumbnailKey?: string
  /** Thumbnail size in px (default 200). */
  thumbnailSize?: number
}

async function processMedia(payload: MediaProcessPayload): Promise<void> {
  if (!payload.key) return
  const storage = getStorageProvider()

  // Download the original.
  const buf = await storage.download(payload.key)
  const isImage =
    payload.key.endsWith('.jpg') ||
    payload.key.endsWith('.jpeg') ||
    payload.key.endsWith('.png') ||
    payload.key.endsWith('.webp')

  if (isImage) {
    const thumbKey =
      payload.thumbnailKey || payload.key.replace(/\.[^.]+$/, '.thumb.webp')
    // Skip if already exists.
    const exists = await storage.exists(thumbKey)
    if (!exists) {
      const thumb = await mediaProcessingService.generateThumbnail(
        buf,
        payload.thumbnailSize ?? 200,
      )
      if (thumb) {
        await storage.upload(thumbKey, thumb, 'image/webp', { public: false })
      }
    }
    return
  }

  // Video transcoding — stub for now. The real implementation would
  // call into ffmpeg (via `fluent-ffmpeg` or a Lambda) to produce
  // 360p / 720p renditions. For now we just emit an audit row.
  if (payload.key.endsWith('.mp4')) {
    auditLog({
      action: 'media.process.video.stub',
      entityType: 'MediaAsset',
      entityId: payload.key,
      actorId: null,
      outcome: 'success',
      reason: 'video transcoding not yet implemented — original retained',
    }).catch(() => {
      /* swallow */
    })
  }
}

registerWorker('media.process', async (payload) => {
  await processMedia((payload as MediaProcessPayload) ?? { key: '' })
})
