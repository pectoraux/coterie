import { NextResponse } from 'next/server'
import { requireUser, AuthError } from '@/lib/auth/session'
import { getPushProvider, WebPushProvider } from '@/lib/push'
import type { PushSubscriptionPayload } from '@/lib/push'
import { newRequestId } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

/**
 * POST /api/push/subscribe
 *
 * Body (PushSubscription-shaped, as returned by `pushManager.subscribe()`):
 *   {
 *     endpoint: string,
 *     expirationTime: number | null,
 *     keys: { p256dh: string, auth: string }
 *   }
 *
 * Stores (upserts) the subscription against the current user. Idempotent on
 * `endpoint` — re-subscribing from the same browser just refreshes the keys.
 */
export async function POST(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const body = (await req.json()) as Partial<PushSubscriptionPayload>

    if (
      !body ||
      typeof body.endpoint !== 'string' ||
      !body.endpoint.startsWith('https://') ||
      !body.keys ||
      typeof body.keys.p256dh !== 'string' ||
      typeof body.keys.auth !== 'string'
    ) {
      return NextResponse.json(
        { error: 'Invalid push subscription payload.', requestId },
        { status: 400 },
      )
    }

    const sub: PushSubscriptionPayload = {
      endpoint: body.endpoint,
      expirationTime: body.expirationTime ?? null,
      keys: {
        p256dh: body.keys.p256dh,
        auth: body.keys.auth,
      },
    }

    const userAgent = req.headers.get('user-agent') || undefined
    const platform = sniffPlatform(userAgent)

    const provider = getPushProvider()
    await provider.subscribe(me.id, sub, { userAgent, platform })

    const isStub =
      provider instanceof WebPushProvider && !provider.isConfigured
    return NextResponse.json({
      ok: true,
      provider: provider.name,
      stub: isStub,
      requestId,
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[POST /api/push/subscribe]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

/**
 * DELETE /api/push/subscribe?endpoint=...
 *
 * Marks the given subscription (or all of the user's subscriptions when
 * `endpoint` is omitted) as inactive. Called when the browser fires
 * `pushSubscription.unsubscribe()` or when the user signs out everywhere.
 */
export async function DELETE(req: Request) {
  const requestId = newRequestId()
  try {
    const me = await requireUser()
    const url = new URL(req.url)
    const endpoint = url.searchParams.get('endpoint') || undefined

    await getPushProvider().unsubscribe(me.id, endpoint || undefined)

    return NextResponse.json({ ok: true, requestId })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[DELETE /api/push/subscribe]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

/**
 * GET /api/push/subscribe
 *
 * Returns the VAPID public key (base64url-encoded) the browser needs to call
 * `pushManager.subscribe({ applicationServerKey })`. Returns 503 when VAPID
 * keys aren't configured (stub mode) so the UI can hide the enable-push button.
 */
export async function GET() {
  const requestId = newRequestId()
  try {
    await requireUser()
    const provider = getPushProvider()
    if (!(provider instanceof WebPushProvider)) {
      return NextResponse.json({
        provider: provider.name,
        publicKey: null,
        stub: false,
        requestId,
      })
    }
    if (!provider.isConfigured) {
      return NextResponse.json(
        {
          error: 'Push notifications are not configured (missing VAPID keys).',
          provider: 'web-push',
          stub: true,
          requestId,
        },
        { status: 503 },
      )
    }
    return NextResponse.json({
      provider: 'web-push',
      publicKey: provider.publicKey,
      subject: provider.subject,
      stub: false,
      requestId,
    })
  } catch (err) {
    if (err instanceof AuthError) {
      return NextResponse.json(
        { error: err.message, requestId },
        { status: err.statusCode },
      )
    }
    console.error('[GET /api/push/subscribe]', err)
    return NextResponse.json(
      { error: 'Internal error', requestId },
      { status: 500 },
    )
  }
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function sniffPlatform(ua?: string): 'ios' | 'android' | 'macos' | 'windows' | 'linux' | 'web' | undefined {
  if (!ua) return undefined
  const lower = ua.toLowerCase()
  if (lower.includes('iphone') || lower.includes('ipad')) return 'ios'
  if (lower.includes('android')) return 'android'
  if (lower.includes('mac os')) return 'macos'
  if (lower.includes('windows')) return 'windows'
  if (lower.includes('linux')) return 'linux'
  return 'web'
}
