/**
 * POST /api/media/upload
 *
 * Multipart form upload. Body fields:
 *   - `file`        — the binary file (required)
 *   - `kind`        — `avatar | cover | evidence | chat_attachment` (required)
 *   - `requestId`   — required when kind=`evidence`
 *   - `conversationId` — required when kind=`chat_attachment`
 *
 * Auth required. Returns `{ url, key, thumbnailUrl?, thumbnailKey? }`.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/auth/session'
import { mediaUploadService } from '@/lib/storage/media-service'
import type { MediaKind } from '@/lib/storage/media-service'
import { auditLog } from '@/lib/audit'
import { ApiError } from '@/lib/api/errors'

export const dynamic = 'force-dynamic'

const ALLOWED_KINDS: MediaKind[] = ['avatar', 'cover', 'evidence', 'chat_attachment']
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024 // 100 MB hard ceiling at the edge

export async function POST(req: Request): Promise<Response> {
  let user
  try {
    user = await getCurrentUser()
    if (!user) {
      throw new ApiError('Authentication required.', {
        code: 'AUTH_REQUIRED',
        statusCode: 401,
      })
    }
    if (user.status === 'suspended') {
      throw new ApiError('Your account is suspended.', {
        code: 'ACCOUNT_SUSPENDED',
        statusCode: 403,
      })
    }
  } catch (err: any) {
    if (err instanceof ApiError) {
      return NextResponse.json(
        { error: err.message, code: err.code },
        { status: err.statusCode },
      )
    }
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const contentType = req.headers.get('content-type') || ''
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    return NextResponse.json(
      { error: 'Expected multipart/form-data', code: 'INVALID_CONTENT_TYPE' },
      { status: 400 },
    )
  }

  let form: FormData
  try {
    form = await req.formData()
  } catch {
    return NextResponse.json(
      { error: 'Could not parse multipart body', code: 'INVALID_BODY' },
      { status: 400 },
    )
  }

  const file = form.get('file')
  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: 'Missing "file" field', code: 'MISSING_FILE' },
      { status: 400 },
    )
  }

  if (file.size > MAX_UPLOAD_BYTES) {
    return NextResponse.json(
      {
        error: `File too large: ${file.size} bytes exceeds ${MAX_UPLOAD_BYTES} byte ceiling`,
        code: 'FILE_TOO_LARGE',
      },
      { status: 413 },
    )
  }

  const kind = String(form.get('kind') || '') as MediaKind
  if (!ALLOWED_KINDS.includes(kind)) {
    return NextResponse.json(
      {
        error: `Invalid "kind": ${kind || '(missing)'}. Allowed: ${ALLOWED_KINDS.join(', ')}`,
        code: 'INVALID_KIND',
      },
      { status: 400 },
    )
  }

  const requestId = form.get('requestId')
  const conversationId = form.get('conversationId')

  if (kind === 'evidence' && !requestId) {
    return NextResponse.json(
      { error: 'kind=evidence requires a requestId field', code: 'MISSING_REQUEST_ID' },
      { status: 400 },
    )
  }
  if (kind === 'chat_attachment' && !conversationId) {
    return NextResponse.json(
      {
        error: 'kind=chat_attachment requires a conversationId field',
        code: 'MISSING_CONVERSATION_ID',
      },
      { status: 400 },
    )
  }

  const buffer = Buffer.from(await file.arrayBuffer())
  const incoming = {
    buffer,
    mimetype: file.type || 'application/octet-stream',
    originalName: file.name || 'upload',
  }

  try {
    let result
    if (kind === 'avatar' || kind === 'cover') {
      result = await mediaUploadService.uploadProfileImage(
        user.id,
        incoming,
        kind,
      )
    } else if (kind === 'evidence') {
      result = await mediaUploadService.uploadVerificationEvidence(
        user.id,
        String(requestId),
        incoming,
      )
    } else {
      result = await mediaUploadService.uploadChatAttachment(
        String(conversationId),
        incoming,
      )
    }

    // Best-effort audit.
    auditLog({
      action: `media.upload.${kind}`,
      entityType: 'MediaAsset',
      entityId: result.key,
      actorId: user.id,
      outcome: 'success',
      after: {
        key: result.key,
        kind,
        mimetype: incoming.mimetype,
        size: buffer.byteLength,
        originalName: incoming.originalName,
      },
    }).catch(() => {
      /* swallow */
    })

    return NextResponse.json(result, { status: 201 })
  } catch (err: any) {
    auditLog({
      action: `media.upload.${kind}`,
      entityType: 'MediaAsset',
      entityId: 'failed',
      actorId: user.id,
      outcome: 'failure',
      reason: err?.message ?? String(err),
    }).catch(() => {
      /* swallow */
    })
    return NextResponse.json(
      {
        error: err?.message || 'Upload failed',
        code: 'UPLOAD_FAILED',
      },
      { status: 400 },
    )
  }
}
