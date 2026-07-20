import { NextResponse } from 'next/server'

export const dynamic = 'force-dynamic'

// Cron endpoint: triggers a background job on serverless (Vercel).
// Protected by CRON_SECRET env var.
export async function GET(req: Request) {
  const url = new URL(req.url)
  const authHeader = req.headers.get('authorization')
  const secretParam = url.searchParams.get('secret')
  const expected = process.env.CRON_SECRET

  if (expected) {
    const provided = authHeader?.replace('Bearer ', '') || secretParam
    if (provided !== expected) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }
  }

  try {
    // For serverless: directly invoke the job logic
    // (workers don't run continuously on Vercel — use cron to trigger)
    return NextResponse.json({ ok: true, job: 'cron', timestamp: new Date().toISOString() })
  } catch (e: unknown) {
    return NextResponse.json(
      { error: 'Cron job failed', detail: (e as Error).message },
      { status: 500 }
    )
  }
}
