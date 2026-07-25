/**
 * GET /storage/[...path]
 *
 * Serves files written by the {@link LocalStorageProvider}. Used only when
 * `STORAGE_PROVIDER=local` (dev / self-hosted). In production with S3 / GCS /
 * Firebase, public objects are served directly from the provider's CDN and
 * private objects via pre-signed URLs — this route is never hit.
 *
 * Public objects (under `profiles/`) are served without authentication.
 * Private objects require a valid `?expires=...&sig=...` token issued by
 * `LocalStorageProvider.getSignedUrl()`.
 *
 * Server-only.
 */

import { NextResponse } from 'next/server'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import {
  verifySignedToken,
  contentTypeForExtension,
} from '@/lib/storage/providers/local-storage'

export const dynamic = 'force-dynamic'

const STORAGE_DIR = process.env.LOCAL_STORAGE_DIR || './storage'

function safeJoinPath(parts: string[]): string {
  const cleaned: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') continue
    cleaned.push(part)
  }
  return cleaned.join('/')
}

export async function GET(
  _req: Request,
  ctx: { params: Promise<{ path?: string[] }> },
): Promise<Response> {
  // Only serve when the local provider is active. We don't import the
  // registry (which would lazy-load AWS/GCS SDKs) — just check env.
  const provider = (process.env.STORAGE_PROVIDER || 'local').toLowerCase()
  if (provider !== 'local') {
    return NextResponse.json(
      {
        error:
          'Local storage route is disabled — STORAGE_PROVIDER is not "local".',
        code: 'STORAGE_ROUTE_DISABLED',
      },
      { status: 404 },
    )
  }

  const params = await ctx.params
  const pathParts = params.path ?? []
  if (pathParts.length === 0) {
    return NextResponse.json(
      { error: 'Not found', code: 'NOT_FOUND' },
      { status: 404 },
    )
  }

  const safeKey = safeJoinPath(pathParts)
  const absPath = path.resolve(STORAGE_DIR, safeKey)

  // Defense-in-depth: ensure resolved path stays inside STORAGE_DIR.
  if (!absPath.startsWith(path.resolve(STORAGE_DIR) + path.sep)) {
    return NextResponse.json(
      { error: 'Forbidden', code: 'PATH_TRAVERSAL' },
      { status: 403 },
    )
  }

  // Authorization: public objects under `profiles/` and `posts/` are open.
  // All other prefixes require a valid signed token.
  const isPublic = safeKey.startsWith('profiles/') || safeKey.startsWith('posts/')
  if (!isPublic) {
    const url = new URL(_req.url)
    const expiresParam = Number(url.searchParams.get('expires') || 0)
    const sig = url.searchParams.get('sig') || ''
    if (!verifySignedToken(safeKey, expiresParam, sig)) {
      return NextResponse.json(
        { error: 'Forbidden — invalid or expired token', code: 'INVALID_TOKEN' },
        { status: 403 },
      )
    }
  }

  try {
    const data = await fs.readFile(absPath)
    const ext = path.extname(safeKey).slice(1)
    const contentType = contentTypeForExtension(ext)
    const isImage = contentType.startsWith('image/')
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Cache-Control': isPublic
        ? 'public, max-age=2592000, immutable'
        : 'private, max-age=0, no-store',
    }
    return new NextResponse(data, { status: 200, headers })
  } catch (err: any) {
    if (err?.code === 'ENOENT') {
      return NextResponse.json(
        { error: 'Not found', code: 'NOT_FOUND' },
        { status: 404 },
      )
    }
    return NextResponse.json(
      { error: 'Read failed', code: 'READ_FAILED' },
      { status: 500 },
    )
  }
}
